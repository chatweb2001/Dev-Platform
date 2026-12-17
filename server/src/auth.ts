import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { config } from './config.js';

export type Kind = 'session' | 'extension' | 'integration';
type TokenPayload = { u: string; k: Kind; e: number; i?: string; n?: string; j?: string };

const MAX_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
const sign = (body: string) => createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
const validKinds = new Set<Kind>(['session', 'extension', 'integration']);

export function signToken(uid: string, kind: Kind, ttlSec: number, extra?: { instanceId: string; label: string } | { integrationId: string }): string {
  if (typeof uid !== 'string' || !uid.trim() || uid.length > 200) throw new Error('Geçersiz kullanıcı kimliği');
  if (!validKinds.has(kind)) throw new Error('Geçersiz token türü');
  if (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > MAX_TOKEN_TTL_SECONDS) {
    throw new Error('Token geçerlilik süresi 1 saniye ile 365 gün arasında olmalı');
  }
  const extension = extra && 'instanceId' in extra ? extra : undefined;
  const integration = extra && 'integrationId' in extra ? extra : undefined;
  if (extension && kind !== 'extension') throw new Error('Chrome bağlantı bilgileri yalnızca extension token için kullanılabilir');
  if (extension && (!/^[a-f0-9-]{36}$/i.test(extension.instanceId) || !extension.label.trim() || extension.label.length > 80)) {
    throw new Error('Geçersiz Chrome bağlantı kimliği veya hesap adı');
  }
  if (integration && kind !== 'integration') throw new Error('MCP entegrasyon kimliği yalnızca integration token için kullanılabilir');
  if (integration && !/^[a-f0-9-]{36}$/i.test(integration.integrationId)) throw new Error('Geçersiz MCP entegrasyon kimliği');
  if (kind === 'integration' && !integration) throw new Error('MCP entegrasyon anahtarı için benzersiz kimlik gerekli');
  if (extra && !extension && !integration) throw new Error('Geçersiz token ek bilgisi');
  const body = Buffer.from(JSON.stringify({
    u: uid,
    k: kind,
    e: Math.floor(Date.now() / 1000) + ttlSec,
    ...(extension ? { i: extension.instanceId, n: extension.label.trim() } : {}),
    ...(integration ? { j: integration.integrationId } : {}),
  })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export type VerifiedToken = {
  uid: string;
  kind: Kind;
  instanceId?: string;
  instanceLabel?: string;
  integrationId?: string;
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
    if (payload.j !== undefined && (typeof payload.j !== 'string' || !/^[a-f0-9-]{36}$/i.test(payload.j))) return null;
    if (payload.k === 'integration' && payload.j === undefined) return null;
    if (payload.k !== 'integration' && payload.j !== undefined) return null;
    return {
      uid: payload.u,
      kind: payload.k as Kind,
      ...(payload.k === 'extension'
        ? { instanceId: payload.i ?? 'legacy', instanceLabel: payload.n ?? 'Eski Chrome bağlantısı' }
        : {}),
      ...(payload.k === 'integration' ? { integrationId: payload.j } : {}),
    };
  } catch {
    return null;
  }
}

// Google Identity Services nonce: each browser sign-in attempt gets a one-time challenge.
const googleClient = new OAuth2Client();
const pendingGoogleNonces = new Map<string, number>();
const GOOGLE_NONCE_TTL_SECONDS = 5 * 60;

export function createGoogleNonce(): string {
  const now = Math.floor(Date.now() / 1000);
  for (const [nonce, expiry] of pendingGoogleNonces) {
    if (expiry <= now) pendingGoogleNonces.delete(nonce);
  }
  if (pendingGoogleNonces.size >= 10000) {
    const oldest = pendingGoogleNonces.keys().next().value;
    if (oldest) pendingGoogleNonces.delete(oldest);
  }
  const nonce = randomBytes(32).toString('base64url');
  pendingGoogleNonces.set(nonce, now + GOOGLE_NONCE_TTL_SECONDS);
  return nonce;
}

// Verify the Google JWT signature, audience, issuer, expiry and one-time nonce
// with Google's supported library. Do not use tokeninfo as a production verifier.
export async function verifyGoogle(
  idToken: string,
  nonce: string,
): Promise<{ sub: string; email: string; name: string; hostedDomain?: string } | null> {
  const now = Math.floor(Date.now() / 1000);
  const nonceExpiry = typeof nonce === 'string' ? pendingGoogleNonces.get(nonce) : undefined;
  if (!config.googleClientId || typeof idToken !== 'string' || !idToken || idToken.length > 10000 ||
      typeof nonce !== 'string' || !nonce || !nonceExpiry || nonceExpiry <= now) return null;

  // Claim the nonce synchronously before awaiting network-backed verification,
  // so two concurrent requests cannot both redeem the same challenge.
  pendingGoogleNonces.delete(nonce);
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: config.googleClientId,
    });
    const payload = ticket.getPayload();
    if (!payload || payload.aud !== config.googleClientId ||
        !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss ?? '') ||
        typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255 ||
        payload.nonce !== nonce || payload.email_verified !== true ||
        typeof payload.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) return null;

    // The challenge was claimed before verification, so it cannot be replayed.
    return {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      name: typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim().slice(0, 120) : payload.email,
      ...(typeof payload.hd === 'string' && payload.hd.trim()
        ? { hostedDomain: payload.hd.trim().toLowerCase() } : {}),
    };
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
