# WhatsBot

Plataforma de atendimento e automação de WhatsApp com React, TypeScript, Express, Baileys 7 e PostgreSQL.

## Arquitetura atual

- **Provedor WhatsApp:** Baileys 7 (WhatsApp Web Multi-Device). Não há integração ativa com Meta Cloud API neste runtime.
- **Backend:** Express em processo Node.js único.
- **Frontend:** React + Vite.
- **Persistência principal:** PostgreSQL via Drizzle ORM. Conversas, contatos, mensagens, campanhas, catálogo, automações, configurações, mídia recebida e credenciais Baileys são persistidos no banco.
- **Autenticação WhatsApp:** `PostgresAuthStateBackend` grava credenciais e Signal Keys na tabela `wa_auth_states`; não depende de disco local persistente.
- **Tempo real:** Server-Sent Events em `/api/events`.
- **Mídia recebida:** armazenada em `wa_media_files` e disponibilizada por `GET /api/media/:id` para usuários autenticados.
- **Identidade:** contatos preservam o JID recebido (PN ou LID); não se deve converter LID em número de telefone por suposição.
- **Grupos:** mensagens de grupos são explicitamente ignoradas até existir modelo de conversas de grupo.

O antigo serviço SQLite em `src/server/db.ts` e o instalador em `scripts/install-sqlite.mjs` permanecem no repositório como legado/ferramenta local; não são a persistência usada pelo servidor Express atual, que importa `pgRepo`.

## Requisitos

- Node.js 22.13 ou superior.
- Banco PostgreSQL acessível pelo servidor.
- Credenciais Firebase para autenticação dos usuários.
- `GEMINI_API_KEY` opcional para respostas generativas. As respostas sobre preço, estoque e catálogo são primeiro resolvidas com os dados reais do PostgreSQL; o modelo não deve inventar valores comerciais.

## Configuração

Copie `.env.example` para `.env` e preencha as variáveis:

| Variável | Uso |
|---|---|
| `PORT` | Porta HTTP (Render injeta automaticamente) |
| `NODE_ENV` | `production` para servir `dist/` |
| `SQL_HOST` | Host do PostgreSQL |
| `SQL_USER` | Usuário de runtime do PostgreSQL |
| `SQL_PASSWORD` | Senha de runtime do PostgreSQL |
| `SQL_DB_NAME` | Nome do banco PostgreSQL |
| `SQL_ADMIN_USER` | Usuário administrativo usado somente pelo Drizzle Kit para aplicar/atualizar o schema |
| `SQL_ADMIN_PASSWORD` | Senha administrativa usada somente pelo Drizzle Kit |
| `JWT_SECRET` | Segredo de aplicação, quando aplicável; nunca versionar |
| `GEMINI_API_KEY` | Opcional; habilita respostas generativas |
| `APP_URL` | URL pública da aplicação |

Nunca versionar segredos, tokens Firebase, credenciais Baileys ou arquivos de banco.

## Preparar o banco

O schema de produção está em `src/db/schema.ts`. Depois de configurar as credenciais administrativas em ambiente seguro, revise e aplique o schema:

```bash
npm install
npm run db:push
```

Não execute alterações de schema em produção sem backup e revisão do diff apresentado pelo Drizzle Kit. O usuário de runtime (`SQL_USER`) deve ter somente as permissões necessárias para operar as tabelas; não precisa ser o usuário administrativo.

## Comandos

```bash
npm install
npm run dev       # servidor Express + Vite
npm test          # testes unitários
npm run lint      # TypeScript
npm run build     # frontend de produção
npm start         # servidor Express de produção
```

## Regras críticas do ciclo de vida Baileys

1. A versão do pacote Baileys **não** é a versão do protocolo WhatsApp Web. Não passar `[7, 2, 2]` à opção `version`; deixar a Baileys usar a versão Web embutida, salvo atualização deliberada e validada.
2. `creds.update` deve persistir imediatamente com `saveCreds()`.
3. Deploy, restart técnico, timeout e substituição de socket encerram o transporte com `socket.end(error)`; não chamar `logout()`.
4. `logout()` e remoção de credenciais só podem ocorrer em desconexão explícita solicitada pelo usuário ou sessão invalidada pelo WhatsApp.
5. Apenas o socket que continua registrado no Map da instância pode alterar o estado ou processar eventos.
6. Deve existir no máximo uma tentativa de conexão ativa por instância.
7. QR, conexão e erro são comunicados por SSE; a rota HTTP de conexão apenas inicia a tentativa e responde `202`.
8. Status de entrega/leitura só podem ser atualizados por recibos reais da Baileys; nunca simular com timers.
9. Persistir o ID retornado por `sendMessage()` e correlacionar `messages.update` com esse ID.
10. PN e LID são endereços distintos. Preservar o JID original e usar `remoteJidAlt` apenas como alias quando fornecido.

## Campanhas e automações

- Campanhas são aceitas por HTTP e executadas em segundo plano pelo `CampaignWorker`; somente contatos com `optInStatus = OPT_IN` entram no público.
- O worker aplica intervalo configurável e jitter entre mensagens, atualiza o progresso e oferece cancelamento.
- O estado da campanha é persistido no PostgreSQL, mas a fila em execução ainda é local ao processo. Uma interrupção ou reinício marca a campanha como cancelada e não permite reenvio do mesmo registro; revise o histórico e crie uma nova campanha se necessário.
- Respostas de catálogo e preço são fundamentadas nos produtos cadastrados, incluindo preço e disponibilidade.

## Deploy no Render

O serviço pode operar sem disco persistente porque a autenticação Baileys e os arquivos de mídia usam PostgreSQL. Configure no painel do Render os valores de `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD` e `SQL_DB_NAME`, além das credenciais Firebase necessárias. O plano Free pode suspender serviços inativos; isso não substitui a necessidade de um PostgreSQL persistente e disponível.

O deploy Vercel deste repositório valida o frontend Vite; ele não comprova que o backend Express está executando.

## Verificações automáticas

O GitHub Actions executa instalação, testes, verificação TypeScript e build. A aprovação desses passos não substitui homologação real do pareamento, reconexão, envio, recibos, mídia e persistência no ambiente Render.

## Limitações conhecidas

- Homologação de conexão e restauração de sessão em ambiente Render ainda precisa de logs/runtime reais.
- Conversas de grupo ainda não são suportadas.
- Emissão e autenticação por API key estão desabilitadas até a implementação completa; integrações devem usar um JWT de sessão.
- A fila de campanhas é local ao processo, sem checkpoint durável por destinatário; campanhas interrompidas são canceladas e não devem ser reexecutadas como o mesmo registro.
- Nem todos os gatilhos e ações exibidos pela interface de automações têm execução implementada; valide cada fluxo antes de ativá-lo em produção.
