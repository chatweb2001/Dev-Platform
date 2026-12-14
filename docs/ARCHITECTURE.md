# Architecture

## Request lifecycle

1. A signed-in browser/desktop/IDE/Unity client creates a chat and posts a task.
2. The server stores the user message and task record in its persistent JSON store.
3. The in-process worker queue dispatches one of four modes: single, team, split, or manager.
4. API providers call their configured provider endpoint. Web providers place a per-user bridge job in the server queue.
5. The Chrome extension polls only the signed-in user's bridge queue, opens the assigned AI site, sends the prompt, waits for the answer, and posts the response back.
6. The task stores the answer, parses safe `<file>` / `<delete>` blocks, and optionally commits changes through the user's own GitHub OAuth token.
7. Web and desktop clients poll the server for status and display the saved conversation. Closing a client does not cancel the server task.

## Persistence model

- Chat and task records: `server/data/db.json`.
- Generated server session key: `server/data/secret.key`.
- Per-user GitHub OAuth credentials: `server/data/github-credentials.json`, encrypted with AES-256-GCM using a key derived from the session secret.
- Docker Compose persists all of the above in `dev_platform_data`.

This is a single-process starter design. It deliberately does not claim multi-node queue correctness. For horizontal scaling, replace JSON persistence with PostgreSQL and the in-process queue with Redis/BullMQ, then add distributed job leasing and idempotency.

## Integration boundaries

- Chrome sites are controlled through DOM selectors in `extension/content.js`; this is not a provider API and may need maintenance after site UI changes.
- VS Code clones supported text files through the Dev Platform API and saves changes through the user's GitHub permissions.
- Unity applies generated source/assets only inside `Assets/` and `Packages/`.
- Minecraft pack generation is an offline JSON-to-pack pipeline; actual game validation happens in a Minecraft test world.
