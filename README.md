# WhatsBot

Plataforma de atendimento e automação de WhatsApp com React, TypeScript, Express, Baileys 7 e SQLite.

## Estado atual do produto

- **Provedor WhatsApp:** Baileys 7.2.2 (WhatsApp Web Multi-Device). Não há integração ativa com Meta Cloud API neste runtime.
- **Backend:** Express em processo Node.js único.
- **Frontend:** React + Vite.
- **Persistência:** SQLite para dados e `useMultiFileAuthState` para credenciais Baileys.
- **Tempo real:** Server-Sent Events em `/api/events`.
- **Identidade:** contatos preservam o JID recebido (PN ou LID); não se deve converter LID em número de telefone por suposição.
- **Grupos:** mensagens de grupos são explicitamente ignoradas até existir modelo de conversas de grupo.

## Requisitos

- Node.js 22.13 ou superior.
- Um diretório persistente para SQLite e credenciais Baileys.
- No Render, persistent disks exigem um plano pago. O plano Free não oferece disco persistente; não publicar produção com dados em filesystem efêmero.

## Configuração

Variáveis principais:

| Variável | Uso |
|---|---|
| `PORT` | Porta HTTP (Render injeta automaticamente) |
| `NODE_ENV` | `production` para servir `dist/` |
| `SQLITE_STORAGE_DIR` | Diretório persistente do SQLite |
| `JWT_SECRET` | Segredo privado de assinatura JWT; definir no ambiente de produção |
| `GEMINI_API_KEY` | Opcional; habilita respostas de IA |
| `APP_URL` | URL pública usada em integrações |

Nunca versionar segredos, credenciais Baileys ou arquivos SQLite.

## Comandos

```bash
npm ci --include=dev
npm run dev       # servidor Express + Vite
npm test          # testes unitários de identidade PN/LID
npm run lint      # TypeScript
npm run build     # frontend de produção
npm start         # servidor Express de produção
```

## Regras críticas do ciclo de vida Baileys

1. A versão do pacote Baileys **não** é a versão do protocolo WhatsApp Web. Não passar `[7, 2, 2]` à opção `version`; deixar a Baileys usar a versão Web embutida, salvo atualização deliberada e validada.
2. `creds.update` deve persistir imediatamente com `saveCreds()`.
3. Deploy, restart técnico, timeout e substituição de socket encerram o transporte com `socket.end(error)`; não chamar `logout()`.
4. `logout()` e remoção de `creds.json` só podem ocorrer em desconexão explícita solicitada pelo usuário ou sessão invalidada pelo WhatsApp.
5. Apenas o socket que continua registrado no Map da instância pode alterar o estado ou processar eventos.
6. Deve existir no máximo uma tentativa de conexão ativa por instância.
7. QR, conexão e erro são comunicados por SSE; a rota HTTP de conexão apenas inicia a tentativa e responde `202`.
8. Status de entrega/leitura só podem ser atualizados por recibos reais da Baileys; nunca simular com timers.
9. Persistir o ID retornado por `sendMessage()` e correlacionar `messages.update` com esse ID.
10. PN e LID são endereços distintos. Preservar o JID original e usar `remoteJidAlt` apenas como alias quando fornecido.

## Persistência e deploy

- SQLite e diretórios de autenticação devem estar no mesmo volume persistente.
- Não usar Render Free para produção com este desenho: o plano não suporta persistent disk.
- `render.yaml` fixa Node 22.13, executa `npm ci --include=dev`, TypeScript e build.
- O deploy Vercel deste repositório valida o frontend Vite; ele não comprova que o backend Express está executando no Render.

## Verificações automáticas

O GitHub Actions executa:
1. `npm ci`
2. `npm test`
3. `npm run lint`
4. `npm run build`

A aprovação desses passos não substitui homologação real do pareamento, reconexão, envio, recibos e persistência no serviço Render.

## Limitações conhecidas a resolver

- Homologação de conexão e restauração de sessão em Render ainda precisa de logs/runtime reais.
- Conversas de grupo ainda não são suportadas.
- Emissão e autenticação por API key estão desabilitadas até a implementação completa; integrações devem usar um JWT de sessão.
- A fila de campanhas ainda precisa de persistência, idempotência e retomada após reinício.
- O mecanismo de automações deve ser alinhado às ações realmente implementadas.
