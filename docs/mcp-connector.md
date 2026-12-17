# Dev-Platform Remote MCP Connector

Dev-Platform exposes a stateless remote Model Context Protocol endpoint:

`POST https://YOUR_PUBLIC_HTTPS_HOST/mcp`

## Authentication

1. Sign in to Dev-Platform.
2. Click **MCP bağlayıcısı** in the top bar.
3. Copy the MCP URL and the generated API key. The key expires after 90 days.
4. Keep the key private. It is scoped to the MCP endpoint only; it cannot call the web app, GitHub OAuth, or Chrome bridge routes.
5. Per-token revocation is not yet implemented. Rotating the session signing secret invalidates all existing session, extension, and integration tokens.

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
- `get_repository_tree`: list safe file paths in a repository.
- `read_repository_file`: read a safe text file (secret paths are blocked by the GitHub layer).
- `create_project_task`: queue a task for an AI provider already connected to this Dev-Platform user. Tasks are read-only; this tool does not authorize edits or commits.
- `get_project_task_status`: inspect a task owned by the authenticated user.

Browser requests that include an `Origin` header are accepted only from the configured `WEB_ORIGINS`; server-to-server MCP requests without `Origin` are accepted. This is an additional DNS-rebinding protection.\n\nAll repository and task access is scoped to the Dev-Platform account represented by the integration token. GitHub OAuth credentials stay on the server and are never returned to the MCP client.

## Protocol

The server supports JSON-RPC over stateless Streamable HTTP POST, MCP initialization, ping, tool discovery, and tool calls. It does not create MCP sessions or implement server-sent event streaming. Write/commit tools and OAuth authorization-code discovery are not included in this first release.
