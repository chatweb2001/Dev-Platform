import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const AI_PROVIDERS = ['gemini', 'groq', 'openrouter', 'mistral', 'openai', 'deepseek', 'xai', 'together'] as const;
export type AiProviderKey = typeof AI_PROVIDERS[number];

type EncryptedAccount = {
  provider: AiProviderKey;
  label: string;
  model?: string;
  createdAt: string;
  iv: string;
  tag: string;
  data: string;
};
export type AiAccountSummary = {
  id: string;
  provider: AiProviderKey;
  label: string;
  model?: string;
  createdAt: string;
};
export type AiAccount = AiAccountSummary & { userId: string; apiKey: string };

const file = path.join(config.dataDir, 'ai-credentials.json');
const key = createHash('sha256').update(config.sessionSecret + ':dev-platform-ai-credentials-v1').digest();
let accounts: Record<string, Record<string, EncryptedAccount>> = {};
try {
  if (fs.existsSync(file)) accounts = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  accounts = {};
}

function persist() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(accounts), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
}

export function isAiProvider(value: unknown): value is AiProviderKey {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value);
}

export function createAiAccount(
  userId: string,
  provider: AiProviderKey,
  label: string,
  apiKey: string,
  model?: string,
): AiAccountSummary {
  if (!userId || userId.length > 200) throw new Error('Geçersiz kullanıcı kimliği.');
  if (!isAiProvider(provider)) throw new Error('Desteklenmeyen API sağlayıcısı.');
  const cleanLabel = label.trim();
  const cleanKey = apiKey.trim();
  const cleanModel = model?.trim();
  if (!cleanLabel || cleanLabel.length > 60) throw new Error('Hesap adı 1-60 karakter olmalı.');
  if (cleanKey.length < 8 || cleanKey.length > 4096) throw new Error('API anahtarı 8-4096 karakter olmalı.');
  if (cleanModel && cleanModel.length > 120) throw new Error('Model adı en fazla 120 karakter olabilir.');

  const id = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(cleanKey, 'utf8'), cipher.final()]);
  const record: EncryptedAccount = {
    provider,
    label: cleanLabel,
    ...(cleanModel ? { model: cleanModel } : {}),
    createdAt: new Date().toISOString(),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
  accounts[userId] ??= {};
  accounts[userId][id] = record;
  persist();
  return { id, provider, label: cleanLabel, ...(cleanModel ? { model: cleanModel } : {}), createdAt: record.createdAt };
}

export function listAiAccounts(userId: string): AiAccountSummary[] {
  return Object.entries(accounts[userId] ?? {}).map(([id, item]) => ({
    id,
    provider: item.provider,
    label: item.label,
    ...(item.model ? { model: item.model } : {}),
    createdAt: item.createdAt,
  }));
}

export function getAiAccount(userId: string, id: string): AiAccount | null {
  const item = accounts[userId]?.[id];
  if (!item) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(item.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(item.tag, 'base64'));
    const apiKey = Buffer.concat([
      decipher.update(Buffer.from(item.data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return {
      id, userId, provider: item.provider, label: item.label,
      ...(item.model ? { model: item.model } : {}),
      createdAt: item.createdAt, apiKey,
    };
  } catch {
    return null;
  }
}

export function deleteAiAccount(userId: string, id: string): boolean {
  const userAccounts = accounts[userId];
  if (!userAccounts || !userAccounts[id]) return false;
  delete userAccounts[id];
  if (!Object.keys(userAccounts).length) delete accounts[userId];
  persist();
  return true;
}
