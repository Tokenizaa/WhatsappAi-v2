# WhatsBot

Plataforma de atendimento e automação de WhatsApp com React, TypeScript, Express, Baileys 7 e PostgreSQL.

## Arquitetura atual

- **Provedor WhatsApp:** Baileys 7 (WhatsApp Web Multi-Device). Não há integração ativa com Meta Cloud API neste runtime.
- **Backend:** Express em processo Node.js único.
- **Frontend:** React + Vite.
- **Persistência principal:** PostgreSQL via Drizzle ORM. Conversas, contatos, mensagens, campanhas, catálogo, automações, configurações, mídia recebida e credenciais Baileys são persistidos no banco.
- **Autenticação WhatsApp:** PostgresAuthStateBackend grava credenciais e Signal Keys na tabela wa_auth_states; não depende de disco local persistente.
- **Tempo real:** Server-Sent Events em /api/events.
- **Mídia recebida:** armazenada em wa_media_files e disponibilizada por GET /api/media/:id para usuários autenticados.
- **Identidade:** contatos preservam o JID recebido (PN ou LID); não se deve converter LID em número de telefone por suposição.
- **Grupos:** mensagens de grupos são explicitamente ignoradas até existir modelo de conversas de grupo.

O antigo serviço SQLite em src/server/db.ts e o instalador em scripts/install-sqlite.mjs permanecem no repositório como legado/ferramenta local; não são a persistência usada pelo servidor Express atual, que importa pgRepo.

## Requisitos

- Node.js 22.13 ou superior.
- Banco PostgreSQL acessível pelo servidor.
- Credenciais Firebase para autenticação dos usuários.
- GEMINI_API_KEY opcional para respostas generativas.

## Configuração

Copie .env.example para .env e preencha as variáveis:

| Variável | Uso |
|---|---|
| PORT | Porta HTTP (Render injeta automaticamente) |
| NODE_ENV | production para servir dist/ |
| SQL_HOST | Host ou socket do PostgreSQL |
| SQL_USER | Usuário de runtime do PostgreSQL |
| SQL_PASSWORD | Senha de runtime do PostgreSQL |
| SQL_DB_NAME | Nome do banco PostgreSQL |
| SQL_MIGRATION_HOST | Host/socket administrativo; vazio usa SQL_HOST |
| SQL_MIGRATION_USER | Identidade dedicada para migrações |
| SQL_MIGRATION_PASSWORD | Senha da identidade de migração |
| SQL_MIGRATION_SSL | TLS validado para conexão TCP; false para socket do Cloud SQL Auth Proxy |
| JWT_SECRET | Segredo de aplicação; nunca versionar |
| GEMINI_API_KEY | Opcional; habilita respostas generativas |
| APP_URL | URL pública da aplicação |

Nunca versionar segredos, tokens Firebase, credenciais Baileys ou arquivos de banco. O usuário de runtime não deve ser proprietário das tabelas nem ter permissão para executar DDL.

## Migrações PostgreSQL (obrigatório)

O comando db:push foi removido do fluxo operacional. Ele pode alterar o schema sem histórico de migrações revisado. O WhatsBot agora usa arquivos SQL versionados em drizzle/ e um ledger PostgreSQL com checksum.

\`\`\`bash
npm install
npm run db:generate             # gera SQL proposto a partir de src/db/schema.ts
npm run db:migrate:check        # valida nomes e conteúdo dos arquivos
npm run db:migrate:plan         # mostra arquivos e checksums locais
npm run db:migrate:status       # compara arquivos com o ledger do banco
npm run db:migrate:verify       # falha se houver pendências ou checksum divergente
npm run db:migrate:apply        # aplica pendências em transações individuais
\`\`\`

**Produção — executar somente após backup confirmado no Cloud SQL:**

\`\`\`bash
NODE_ENV=production npm run db:migrate:apply -- --confirm-production --backup-confirmed
\`\`\`

Garantias do runner:
- usa credencial administrativa separada de SQL_USER/SQL_PASSWORD;
- exige flag explícita de aplicação;
- exige confirmação de ambiente e backup para execução em produção;
- serializa processos com PostgreSQL advisory lock;
- registra nome, checksum SHA-256, horário, executor e duração em public.whatsbot_schema_migrations;
- aplica cada arquivo e registra seu checksum na mesma transação;
- recusa arquivos alterados depois de aplicados e migrações registradas que desapareceram do repositório;
- em erro, faz rollback da migração corrente e interrompe o processo;
- não executa migrações automaticamente durante a inicialização do servidor.

**Primeiro uso no banco existente:** antes de criar a primeira migração funcional, faça inventário do schema real (tabelas, colunas, índices, constraints e tipos) e compare com src/db/schema.ts. Não aplique um baseline inferido do TypeScript: o banco já contém dados e pode ter diferenças de produção. O ledger será criado pelo runner no primeiro apply que encontrar arquivos SQL versionados.

Para Cloud SQL, prefira Cloud SQL Auth Proxy/connector ou socket da integração Cloud Run. Não exponha o banco publicamente para facilitar migrações. Use backup/snapshot gerenciado pelo Cloud SQL e teste restauração antes de mudanças estruturais relevantes.

## Comandos

\`\`\`bash
npm install
npm run dev       # servidor Express + Vite
npm test          # testes unitários
npm run lint      # TypeScript
npm run build     # frontend de produção
npm start         # servidor Express de produção
\`\`\`

## Regras críticas do ciclo de vida Baileys

1. A versão do pacote Baileys não é a versão do protocolo WhatsApp Web. Não passar [7, 2, 2] à opção version; deixar a Baileys usar a versão Web embutida, salvo atualização deliberada e validada.
2. creds.update deve persistir imediatamente com saveCreds().
3. Deploy, restart técnico, timeout e substituição de socket encerram o transporte com socket.end(error); não chamar logout().
4. logout() e remoção de credenciais só podem ocorrer em desconexão explícita solicitada pelo usuário ou sessão invalidada pelo WhatsApp.
5. Apenas o socket que continua registrado no Map da instância pode alterar o estado ou processar eventos.
6. Deve existir no máximo uma tentativa de conexão ativa por instância.
7. QR, conexão e erro são comunicados por SSE; a rota HTTP de conexão apenas inicia a tentativa e responde 202.
8. Status de entrega/leitura só podem ser atualizados por recibos reais da Baileys; nunca simular com timers.
9. Persistir o ID retornado por sendMessage() e correlacionar messages.update com esse ID.
10. PN e LID são endereços distintos. Preservar o JID original e usar remoteJidAlt apenas como alias quando fornecido.

## Campanhas e automações

- Campanhas são aceitas por HTTP e executadas em segundo plano pelo CampaignWorker; somente contatos com optInStatus = OPT_IN entram no público.
- O worker aplica intervalo configurável e jitter entre mensagens, atualiza o progresso e oferece cancelamento.
- O estado da campanha é persistido no PostgreSQL, mas a fila em execução ainda é local ao processo. Uma interrupção ou reinício marca a campanha como cancelada e não permite reenvio do mesmo registro; revise o histórico e crie uma nova campanha se necessário.
- Respostas de catálogo e preço são fundamentadas nos produtos cadastrados, incluindo preço e disponibilidade.

## Deploy

O backend Express precisa de PostgreSQL persistente e disponível. O deploy do frontend Vite isoladamente não comprova que o backend está executando. Em Cloud Run, configure a integração Cloud SQL e injete as credenciais do usuário de runtime por Secret Manager.

## Verificações automáticas

O GitHub Actions executa instalação, testes, verificação TypeScript, validação dos arquivos de migração e build. A aprovação desses passos não substitui homologação real de conexão, migração e restauração do Cloud SQL.

## Limitações conhecidas

- Homologação de conexão e restauração de sessão em ambiente de produção ainda precisa de logs/runtime reais.
- Conversas de grupo ainda não são suportadas.
- Emissão e autenticação por API key devem ser verificadas antes de habilitar integrações externas.
- A fila de campanhas é local ao processo, sem checkpoint durável por destinatário; campanhas interrompidas são canceladas e não devem ser reexecutadas como o mesmo registro.
- Nem todos os gatilhos e ações exibidos pela interface de automações têm execução implementada; valide cada fluxo antes de ativá-lo.
