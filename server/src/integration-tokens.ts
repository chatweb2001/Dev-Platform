import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

type IntegrationTokenRecord = { id: string; expiresAt: number };
const file = path.join(config.dataDir, 'integration-tokens.json');
let records: Record<string, IntegrationTokenRecord> = {};

try {
  if (fs.existsSync(file)) {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) records = parsed;
  }
} catch {
  records = {};
}

function persist() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(records), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function saveIntegrationToken(userId: string, id: string, expiresAt: number) {
  if (!userId.trim() || !/^[a-f0-9-]{36}$/i.test(id) || !Number.isSafeInteger(expiresAt)) {
    throw new Error('Geçersiz MCP entegrasyon anahtarı kaydı.');
  }
  // Only one active MCP key per Dev-Platform account. Issuing a replacement
  // immediately invalidates the previous key, even across server restarts.
  records[userId] = { id, expiresAt };
  persist();
}

export function isIntegrationTokenActive(userId: string, id: string): boolean {
  const record = records[userId];
  if (!record || record.id !== id) return false;
  if (!Number.isSafeInteger(record.expiresAt) || record.expiresAt <= Math.floor(Date.now() / 1000)) {
    delete records[userId];
    persist();
    return false;
  }
  return true;
}

export function hasActiveIntegrationToken(userId: string): boolean {
  const record = records[userId];
  if (!record) return false;
  return isIntegrationTokenActive(userId, record.id);
}

export function revokeIntegrationToken(userId: string): boolean {
  if (!records[userId]) return false;
  delete records[userId];
  persist();
  return true;
}
