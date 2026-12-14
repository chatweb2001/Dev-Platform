# Dev Platform Desktop Client

Electron desktop shell for the same web workspace served by the Dev Platform server. It uses the same Google login, saved chats, task queue, AI providers and GitHub connection as the web app.

## Run on Windows

Start the Dev Platform server first. Then from the repository root:

```powershell
pnpm install
$env:DEV_PLATFORM_URL="http://127.0.0.1:3000"
pnpm dev:desktop
```

For a deployed server, set `DEV_PLATFORM_URL` to its HTTPS URL. The desktop app does not contain separate chat storage: conversations and work remain on the server when the app is closed.
