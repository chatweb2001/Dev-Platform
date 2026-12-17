import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const e = process.env;
const dataDir = e.DATA_DIR ?? './data';
const port = Number(e.PORT ?? 3000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT 1-65535 arasında geçerli bir sayı olmalı');
}

function positiveInteger(value: string | undefined, fallback: number, name: string, max: number): number {
  const parsed = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`${name} 1 ile ${max} arasında geçerli bir tam sayı olmalı`);
  }
  return parsed;
}

function secret(): string {
  if (e.SESSION_SECRET?.trim()) {
    if (e.SESSION_SECRET.trim().length < 32) {
      throw new Error('SESSION_SECRET en az 32 karakter olmalı');
    }
    return e.SESSION_SECRET.trim();
  }

  const f = path.join(dataDir, 'secret.key');
  try {
    const existing = fs.readFileSync(f, 'utf8').trim();
    if (existing.length < 32) throw new Error('data/secret.key en az 32 karakter olmalı; güvenli yeni bir anahtar oluştur.');
    return existing;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('data/secret.key')) throw error;
    const value = randomBytes(32).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    try {
      fs.writeFileSync(f, value, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      return value;
    } catch (error) {
      // Aynı anda iki süreç ilk kurulumu yaparsa oluşturulmuş anahtarı oku.
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return fs.readFileSync(f, 'utf8').trim();
      throw error;
    }
  }
}

const webOrigins = (e.WEB_ORIGINS ?? `http://localhost:${port},http://127.0.0.1:${port}`)
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

export const config = {
  port,
  host: e.HOST ?? (e.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
  dataDir,
  webDir: e.WEB_DIR ?? '../web',
  webOrigins,
  sessionSecret: secret(),
  googleClientId: e.GOOGLE_CLIENT_ID ?? '',
  githubOAuthClientId: e.GITHUB_OAUTH_CLIENT_ID ?? '',
  githubOAuthClientSecret: e.GITHUB_OAUTH_CLIENT_SECRET ?? '',
  githubOAuthCallbackUrl: e.GITHUB_OAUTH_CALLBACK_URL ?? `http://localhost:${port}/auth/github/callback`,
  githubOAuthScope: e.GITHUB_OAUTH_SCOPE ?? 'public_repo',
  allowDevLogin: e.ALLOW_DEV_LOGIN === '1' && e.NODE_ENV !== 'production' && !e.GOOGLE_CLIENT_ID?.trim(),
  concurrency: positiveInteger(e.TASK_CONCURRENCY, 2, 'TASK_CONCURRENCY', 32),
  bridgeTimeoutMs: positiveInteger(e.BRIDGE_TIMEOUT_MS, 1800000, 'BRIDGE_TIMEOUT_MS', 7200000),
  bridgeLeaseMs: positiveInteger(e.BRIDGE_LEASE_MS, 600000, 'BRIDGE_LEASE_MS', 3600000),
  allowedEmails: (e.ALLOWED_EMAILS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
  githubAllowedRepos: (e.GITHUB_ALLOWED_REPOS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
  keys: {
    gemini: () => process.env.GEMINI_API_KEY ?? '',
    groq: () => process.env.GROQ_API_KEY ?? '',
    openrouter: () => process.env.OPENROUTER_API_KEY ?? '',
    mistral: () => process.env.MISTRAL_API_KEY ?? '',
    openai: () => process.env.OPENAI_API_KEY ?? '',
    deepseek: () => process.env.DEEPSEEK_API_KEY ?? '',
    xai: () => process.env.XAI_API_KEY ?? '',
    together: () => process.env.TOGETHER_API_KEY ?? '',
  },
};
