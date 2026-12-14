// Chrome eklentisi köprüsü (API'si olmayan siteler: ChatGPT, Claude.ai, Gemini web, DeepSeek...).
// İş KULLANICIYA aittir: yalnızca o kullanıcının eklentisi alabilir.
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { Ctx } from './types.js';

interface Job {
  id: string; userId: string; site: string; prompt: string; ctx: Ctx; claimed: boolean; claimedAt: number;
  resolve: (t: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout;
}
const jobs = new Map<string, Job>();
const heartbeats = new Map<string, Map<string, number>>();
const KNOWN_SITES = new Set(['chatgpt', 'claude', 'gemini', 'deepseek']);

export function touchBridge(userId: string, sites: string[]) {
  const now = Date.now();
  let user = heartbeats.get(userId);
  if (!user) { user = new Map(); heartbeats.set(userId, user); }
  for (const site of sites) if (KNOWN_SITES.has(site)) user.set(site, now);
}

export function isBridgeConnected(userId: string, site: string) {
  const seen = heartbeats.get(userId)?.get(site) ?? 0;
  return Date.now() - seen < 90000;
}

export function submitBridge(userId: string, site: string, prompt: string, ctx: Ctx): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      jobs.delete(id);
      reject(new Error(`Eklenti ${site} için ${config.bridgeTimeoutMs / 1000} sn içinde cevap vermedi (eklenti açık ve giriş yapılmış mı?)`));
    }, config.bridgeTimeoutMs);
    jobs.set(id, { id, userId, site, prompt, ctx, claimed: false, claimedAt: 0, resolve, reject, timer });
  });
}

export function pullBridge(userId: string, sites: string[]) {
  touchBridge(userId, sites);
  const now = Date.now();
  for (const j of jobs.values()) {
    // Eklenti arada kapanırsa kira süresi dolunca aynı iş tekrar alınabilir.
    if ((!j.claimed || now - j.claimedAt > config.bridgeLeaseMs) && j.userId === userId && sites.includes(j.site)) {
      j.claimed = true;
      j.claimedAt = now;
      return { id: j.id, site: j.site, prompt: j.prompt, repo: j.ctx.repo, topic: j.ctx.topic };
    }
  }
  return null;
}

export function pushBridge(userId: string, id: string, text: string, error?: string): boolean {
  const j = jobs.get(id);
  if (!j || j.userId !== userId) return false;
  clearTimeout(j.timer); jobs.delete(id);
  if (error) j.reject(new Error(error)); else j.resolve(text);
  return true;
}
export const pendingBridge = () => jobs.size;
