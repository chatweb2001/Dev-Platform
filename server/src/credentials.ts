import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from './config.js';

type Encrypted = { iv: string; tag: string; data: string };
const file = path.join(config.dataDir, 'github-credentials.json');
const key = createHash('sha256').update(config.sessionSecret).digest();
let values: Record<string, Encrypted> = {};
try { if (fs.existsSync(file)) values = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { values = {}; }

function persist() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(values), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
export function saveGithubToken(userId: string, token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  values[userId] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  persist();
}
export function readGithubToken(userId: string): string | null {
  const item = values[userId]; if (!item) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(item.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(item.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(item.data, 'base64')), decipher.final()]).toString('utf8');
  } catch { return null; }
}
export function removeGithubToken(userId: string) {
  delete values[userId]; persist();
}
