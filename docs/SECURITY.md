# Security model and deployment notes

- User web sessions are HMAC-signed. Chrome bridge tokens have a restricted route scope; IDE/Unity integration tokens are separate and time-limited.
- GitHub account linking uses OAuth state signed with a separate domain prefix and expiring state token.
- GitHub OAuth tokens are encrypted at rest using AES-256-GCM. Preserve `SESSION_SECRET` and the persistent data volume; changing the secret requires users to reconnect GitHub.
- GitHub API requests use the signed-in user's token. Without a connection, public repositories can be viewed anonymously; commits require a user token and GitHub push permission.
- AI-generated paths are checked to reject traversal, `.git`, and secret files such as `.env`. Commits are limited in size and file count.
- Google account creation is just a Dev Platform user record after a verified Google sign-in. The system does not create external Google/AI accounts or bypass third-party login challenges.
- Do not expose the raw application port publicly. Put it behind HTTPS and a reverse proxy, configure `ALLOWED_EMAILS` where appropriate, and use GitHub's least-privilege OAuth scope.
- Keep `server/.env`, `server/data/`, session tokens and API keys private. Never paste secrets into prompts or commit them.
- Before public multi-user deployment, add rate limiting, audit logs, session revocation, CSRF/OAuth abuse monitoring, backups, and a PostgreSQL/Redis-based multi-instance persistence layer.
