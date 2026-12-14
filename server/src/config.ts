import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const e = process.env;
const dataDir = e.DATA_DIR ?? './data';

function secret(): string {
  if (e.SESSION_SECRET) return e.SESSION_SECRET;
  const f = path.join(dataDir, 'secret.key');
  try { return fs.readFileSync(f, 'utf8'); } catch {
    const s = randomBytes(32).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(f, s);
    return s;
  }
}

export const config = {
  port: Number(e.PORT ?? 3000),
  dataDir,
  webDir: e.WEB_DIR ?? '../web',
  sessionSecret: secret(),
  googleClientId: e.GOOGLE_CLIENT_ID ?? '',
  githubOAuthClientId: e.GITHUB_OAUTH_CLIENT_ID ?? '',
  githubOAuthClientSecret: e.GITHUB_OAUTH_CLIENT_SECRET ?? '',
  githubOAuthCallbackUrl: e.GITHUB_OAUTH_CALLBACK_URL ?? 'http://localhost:3000/auth/github/callback',
  githubOAuthScope: e.GITHUB_OAUTH_SCOPE ?? 'public_repo',
  allowDevLogin: e.ALLOW_DEV_LOGIN === '1' && e.NODE_ENV !== 'production',
  concurrency: Number(e.TASK_CONCURRENCY ?? 2),
  bridgeTimeoutMs: Number(e.BRIDGE_TIMEOUT_MS ?? 1800000),
  bridgeLeaseMs: Number(e.BRIDGE_LEASE_MS ?? 600000),
  allowedEmails: (e.ALLOWED_EMAILS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
  githubAllowedRepos: (e.GITHUB_ALLOWED_REPOS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
  keys: {
    gemini: () => process.env.GEMINI_API_KEY ?? '',
    groq: () => process.env.GROQ_API_KEY ?? '',
    openrouter: () => process.env.OPENROUTER_API_KEY ?? '',
    mistral: () => process.env.MISTRAL_API_KEY ?? '',
  },
};
