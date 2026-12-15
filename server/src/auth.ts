import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { config } from './config.js';

export type Kind = 'session' | 'extension' | 'integration';
type TokenPayload = { u: string; k: Kind; e: number; i?: string; n?: string };

const MAX_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
const sign = (body: string) => createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
const validKinds = new Set<Kind>(['session', 'extension', 'integration']);

export function signToken(uid: string, kind: Kind, ttlSec: number, extension?: { instanceId: string; label: string }): string {
  if (typeof uid !== 'string' || !uid.trim() || uid.length > 200) throw new Error('Geçersiz kullanıcı kimliği');
  if (!validKinds.has(kind)) throw new Error('Geçersiz token türü');
  if (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > MAX_TOKEN_TTL_SECONDS) {
    throw new Error('Token geçerlilik süresi 1 saniye ile 365 gün arasında olmalı');
  }
  if (extension && kind !== 'extension') throw new Error('Chrome bağlantı bilgileri yalnızca extension token için kullanılabilir');
  if (extension && (!/^[a-f0-9-]{36}$/i.test(extension.instanceId) || !extension.label.trim() || extension.label.length > 80)) {
    throw new Error('Geçersiz Chrome bağlantı kimliği veya hesap adı');
  }
  const body = Buffer.from(JSON.stringify({
    u: uid,
    k: kind,
    e: Math.floor(Date.now() / 1000) + ttlSec,
    ...(extension ? { i: extension.instanceId, n: extension.label.trim() } : {}),
  })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export type VerifiedToken = {
  uid: string;
  kind: Kind;
  instanceId?: string;
  instanceLabel?: string;
};

export function verifyToken(tok: string): VerifiedToken | null {
  if (typeof tok !== 'string' || tok.length > 4096) return null;
  const parts = tok.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(sig)) return null;

  const expected = Buffer.from(sign(body));
  const supplied = Buffer.from(sig);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<TokenPayload>;
    if (typeof payload.u !== 'string' || !payload.u.trim() || payload.u.length > 200) return null;
    if (typeof payload.k !== 'string' || !validKinds.has(payload.k as Kind)) return null;
    if (!Number.isSafeInteger(payload.e) || (payload.e as number) <= Math.floor(Date.now() / 1000)) return null;
    if (payload.i !== undefined && (typeof payload.i !== 'string' || !/^[a-f0-9-]{36}$/i.test(payload.i))) return null;
    if (payload.n !== undefined && (typeof payload.n !== 'string' || !payload.n.trim() || payload.n.length > 80)) return null;
    if ((payload.i === undefined) !== (payload.n === undefined)) return null;
    return {
      uid: payload.u,
      kind: payload.k as Kind,
      ...(payload.k === 'extension'
        ? { instanceId: payload.i ?? 'legacy', instanceLabel: payload.n ?? 'Eski Chrome bağlantısı' }
        : {}),
    };
  } catch {
    return null;
  }
}

// Google ID token doğrulaması. Ağ hataları giriş rotasını 500'e düşürmemeli.
export async function verifyGoogle(idToken: string): Promise<{ email: string; name: string } | null> {
  if (!config.googleClientId || typeof idToken !== 'string' || !idToken || idToken.length > 10000) return null;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), {
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });
    if (!r.ok) return null;
    const j = await r.json() as { aud?: string; email?: string; email_verified?: boolean | string; name?: string };
    if (j.aud !== config.googleClientId || String(j.email_verified) !== 'true' ||
        typeof j.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(j.email)) return null;
    return { email: j.email.trim().toLowerCase(), name: typeof j.name === 'string' && j.name.trim() ? j.name.trim().slice(0, 120) : j.email };
  } catch {
    return null;
  }
}

// OAuth state tek kullanımlıktır. İmzaya ek olarak sunucu belleğinde nonce tutulur;
// callback tekrar oynatılırsa veya süreç yeniden başladıysa doğrulama reddedilir.
const pendingOAuthStates = new Map<string, number>();

export function signOAuthState(uid: string, ttlSec = 600): string {
  if (typeof uid !== 'string' || !uid.trim() || uid.length > 200) throw new Error('Geçersiz kullanıcı kimliği');
  if (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > 600) throw new Error('OAuth state süresi 1-600 saniye olmalı');

  const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;
  const nonce = randomBytes(16).toString('hex');
  const body = Buffer.from(JSON.stringify({ u: uid, e: expiresAt, n: nonce })).toString('base64url');
  const sig = createHmac('sha256', config.sessionSecret).update('github-oauth:' + body).digest('base64url');

  const now = Math.floor(Date.now() / 1000);
  for (const [key, expiry] of pendingOAuthStates) if (expiry <= now) pendingOAuthStates.delete(key);
  pendingOAuthStates.set(nonce, expiresAt);
  return body + '.' + sig;
}

export function verifyOAuthState(state: string): string | null {
  if (typeof state !== 'string' || state.length > 2048) return null;
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(sig)) return null;

  const expected = Buffer.from(createHmac('sha256', config.sessionSecret).update('github-oauth:' + body).digest('base64url'));
  const supplied = Buffer.from(sig);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u?: unknown; e?: unknown; n?: unknown };
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.u !== 'string' || !payload.u.trim() || payload.u.length > 200 ||
        !Number.isSafeInteger(payload.e) || (payload.e as number) <= now ||
        typeof payload.n !== 'string' || !/^[a-f0-9]{32}$/.test(payload.n)) return null;
    const registeredExpiry = pendingOAuthStates.get(payload.n);
    if (!registeredExpiry || registeredExpiry !== payload.e) return null;
    pendingOAuthStates.delete(payload.n);
    return payload.u;
  } catch {
    return null;
  }
}
