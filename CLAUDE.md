# CLAUDE.md

## Project identity

WhatsBot is a React + TypeScript frontend with an Express/Node backend. The only active WhatsApp transport is **Baileys 7.2.2**. Do not reintroduce Meta Cloud API assumptions or provider abstractions unless explicitly requested and implemented end-to-end.

## Runtime layout

- `server.ts`: Express API, auth middleware, SSE endpoint, Vite development middleware, production static hosting.
- `src/server/whatsapp-engine.ts`: Baileys socket/session lifecycle, message processing, automations, chatbot and webhooks.
- `src/server/whatsapp-identity.ts`: PN/LID normalization and inbound identity resolution.
- `src/server/db.ts`: SQLite-backed application data.
- `src/server/sqlite-bootstrap.ts`: SQLite path resolution and schema.
- `src/server/auth.ts`: JWT/session authentication and RBAC.
- `src/services/api.ts`: frontend REST client.
- `src/components/`: React screens.
- `src/types/index.ts`: shared domain types.

## Required invariants

### Baileys

1. The Baileys npm package version is not the WhatsApp Web protocol version. Do not pass the package version (for example `[7, 2, 2]`) to `makeWASocket({ version })`. Prefer the bundled default unless a protocol-version update is explicitly validated.
2. Persist auth changes using `creds.update` and `saveCreds()`.
3. A transport restart, deploy shutdown, socket replacement, or QR timeout must not call `logout()` or delete `creds.json`.
4. Explicit user disconnect may call `logout()` and remove credentials.
5. Retired/replaced sockets must not update the current instance or process messages.
6. Keep one active connection attempt and one active socket owner per instance. Cancel and settle pending promises on disconnect/restart.
7. Connection HTTP routes start the attempt and return promptly; QR/open/close/error state is delivered through SSE.
8. Do not invent delivered/read states. Correlate provider receipts with the actual message key returned by `sendMessage()`.
9. Preserve PN and LID as distinct JID forms. Use the inbound primary JID for replies; never synthesize a PN from a LID.
10. Group JIDs are not personal phone numbers. Group support requires an explicit group conversation model.

### Persistence

- Never seed demo rows because the `instances` table is empty. Determine whether any application table contains persisted data.
- If persisted data cannot be read safely, fail startup rather than replacing it with seed data.
- SQLite writes must be transactional and persistence failures must propagate.
- SQLite and Baileys auth files require a persistent mounted volume in production.
- Render Free does not support persistent disks. Do not claim durable session restoration on that plan.

### Authentication and authorization

- Every non-public API route must pass authenticated-session middleware.
- Mutating routes must also enforce role permissions.
- JWTs must be bound to the exact active session ID; revoking a session must revoke its access tokens.
- Do not add hard-coded production secrets or credentials.
- API-key authentication is not yet implemented. Do not document generated API keys as usable bearer tokens until middleware and permission scopes exist.

### Messaging

- Save a message as sent only after the Baileys send call returns a provider message key.
- Keep provider message ID and destination JID.
- Update delivery/read status only from Baileys receipts.
- Never mark a campaign delivered merely because the socket accepted the send call.
- Contacts are not marketing opt-ins by default. Campaigns require explicit `OPT_IN`.
- Campaign targeting must honor selected tags and prevent duplicate starts.

## Commands

```bash
npm ci --include=dev
npm test
npm run lint
npm run build
npm run dev
npm start
```

Node runtime: 22.13.0 or newer. `tsx` is a production dependency because `npm start` executes `server.ts` directly.

## Change and verification rules

- Work directly on `main` unless the user explicitly asks for another branch.
- Before editing, fetch the current `main` file and use its latest SHA.
- Do not claim a fix is complete based only on code changes.
- Report separately: commit SHA, GitHub Actions test/typecheck/build result, Vercel frontend deployment result, and Render backend runtime result.
- A Vercel static Vite deployment does not prove the Express/SQLite/Baileys backend is running.
- Never print or request QR payloads, `creds.json`, JWT secrets, refresh tokens, API keys, or Signal keys in logs or reports.
- When changing Baileys behavior, compare against the matching installed version's official docs/source, not examples from another major version.
