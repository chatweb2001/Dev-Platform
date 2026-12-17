# Dev-Platform Remote MCP Connector

Dev-Platform exposes a stateless remote Model Context Protocol endpoint:

`POST https://YOUR_PUBLIC_HTTPS_HOST/mcp`

## Authentication

1. Sign in to Dev-Platform.
2. Click **MCP bağlayıcısı** in the top bar.
3. Copy the MCP URL and the generated API key. The key expires after 90 days.
4. Keep the key private. It is scoped to the MCP endpoint only; it cannot call the web app, GitHub OAuth, or Chrome bridge routes.
5. Only one MCP key can be active per Dev-Platform account. Generating a replacement immediately invalidates the previous key.
6. Use **MCP bağlantısını iptal et** in the workspace to revoke the active key at any time. Revocation is persisted across server restarts.

Configure the client to send:

`Authorization: Bearer YOUR_INTEGRATION_TOKEN`

Claude custom connectors can use **API key** authentication with the **Authorization: Bearer** send-as option.

## Claude setup

1. Deploy Dev-Platform behind public HTTPS on port 443.
2. Open Claude → Settings → Connectors → Add → Add custom connector.
3. Enter `https://YOUR_PUBLIC_HTTPS_HOST/mcp`.
4. Choose API key authentication and send it as `Authorization: Bearer`.
5. Paste the generated integration token and finish adding the connector.

A local `http://127.0.0.1:3000/mcp` URL is not reachable from Claude's cloud connector service.

## Available tools

- `list_github_repositories`: list repositories available to the connected GitHub account.
- `list_ai_providers`: list the account's connected AI API/browser providers without exposing API keys.
- `get_repository_tree`: list safe file paths in a repository.
- `read_repository_file`: read a safe text file (secret paths are blocked by the GitHub layer).
- `create_project_task`: queue a task for an AI provider already connected to this Dev-Platform user. Tasks are read-only; this tool does not authorize edits or commits.
- `get_project_task_status`: inspect a task owned by the authenticated user.

Browser requests that include an `Origin` header are accepted only from the configured `WEB_ORIGINS`; server-to-server MCP requests without `Origin` are accepted. This is an additional DNS-rebinding protection.

All repository and task access is scoped to the Dev-Platform account represented by the integration token. GitHub OAuth credentials stay on the server and are never returned to the MCP client.

## Protocol

The server supports the current stateless Streamable HTTP revision (2026-07-28), including the optional `server/discover` capability probe. Requests carry the protocol version in `_meta`; optional client identity/capability metadata is validated when supplied. The server validates the `MCP-Protocol-Version`, `Mcp-Method`, and applicable `Mcp-Name` headers against the request body. Modern clients do not send the legacy `initialize` handshake. Compatibility handling remains for older 2025-03-26, 2025-06-18, and 2025-11-25 clients. The server intentionally does not create protocol sessions or open standalone SSE streams; JSON responses are supported by Streamable HTTP. Requests with a disallowed browser `Origin` are rejected. Write/commit tools and OAuth authorization-code discovery are not included.
