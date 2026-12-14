import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { config } from './config.js';

export type Kind = 'session' | 'extension' | 'integration';
const sign = (body: string) => createHmac('sha256', config.sessionSecret).update(body).digest('base64url');

export function signToken(uid: string, kind: Kind, ttlSec: number): string {
  const body = Buffer.from(JSON.stringify({ u: uid, k: kind, e: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function verifyToken(tok: string): { uid: string; kind: Kind } | null {
  const [body, sig] = tok.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.e < Date.now() / 1000 ? null : { uid: p.u, kind: p.k };
  } catch { return null; }
}

// Google ile giriş: tarayıcıdaki Google butonundan gelen ID token doğrulanır.
export async function verifyGoogle(idToken: string): Promise<{ email: string; name: string } | null> {
  if (!config.googleClientId) return null;
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken));
  if (!r.ok) return null;
  const j: any = await r.json();
  if (j.aud !== config.googleClientId || String(j.email_verified) !== 'true') return null;
  return { email: j.email, name: j.name ?? j.email };
}

export function signOAuthState(uid: string, ttlSec = 600): string {
  const body = Buffer.from(JSON.stringify({ u: uid, e: Math.floor(Date.now() / 1000) + ttlSec, n: randomBytes(16).toString('hex') })).toString('base64url');
  const sig = createHmac('sha256', config.sessionSecret).update('github-oauth:' + body).digest('base64url');
  return body + '.' + sig;
}
export function verifyOAuthState(state: string): string | null {
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', config.sessionSecret).update('github-oauth:' + body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return typeof p.u === 'string' && p.e >= Date.now() / 1000 ? p.u : null;
  } catch { return null; }
}
