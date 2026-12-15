// Chrome eklentisi köprüsü. Her iş, yalnızca onu oluşturan kullanıcıya ait eklentiye verilir.
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { Ctx } from './types.js';

export const BRIDGE_SITES = ['chatgpt', 'claude', 'gemini', 'deepseek'] as const;
export type BridgeSite = typeof BRIDGE_SITES[number];
export const isBridgeSite = (value: unknown): value is BridgeSite =>
  typeof value === 'string' && (BRIDGE_SITES as readonly string[]).includes(value);

interface Job {
  id: string;
  userId: string;
  site: BridgeSite;
  prompt: string;
  ctx: Ctx;
  claimed: boolean;
  claimedAt: number;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const jobs = new Map<string, Job>();
const heartbeats = new Map<string, Map<BridgeSite, number>>();

export function touchBridge(userId: string, sites: string[]) {
  if (!userId || !Array.isArray(sites)) return;
  const now = Date.now();
  let user = heartbeats.get(userId);
  if (!user) {
    user = new Map();
    heartbeats.set(userId, user);
  }
  for (const site of sites) if (isBridgeSite(site)) user.set(site, now);
}

export function isBridgeConnected(userId: string, site: string) {
  if (!isBridgeSite(site)) return false;
  const seen = heartbeats.get(userId)?.get(site) ?? 0;
  return Date.now() - seen < 90000;
}

export function submitBridge(userId: string, site: string, prompt: string, ctx: Ctx): Promise<string> {
  if (!userId || !isBridgeSite(site)) return Promise.reject(new Error('Geçersiz Chrome köprü kullanıcısı veya sağlayıcısı'));
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 30000) {
    return Promise.reject(new Error('Chrome köprü mesajı boş olamaz ve 30.000 karakteri aşamaz'));
  }

  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      jobs.delete(id);
      reject(new Error(`Eklenti ${site} için ${Math.round(config.bridgeTimeoutMs / 1000)} sn içinde cevap vermedi. Eklenti açık ve AI sitesinde oturum açık mı?`));
    }, config.bridgeTimeoutMs);
    jobs.set(id, { id, userId, site, prompt, ctx, claimed: false, claimedAt: 0, resolve, reject, timer });
  });
}

export function pullBridge(userId: string, sites: string[]) {
  touchBridge(userId, sites);
  const allowedSites = sites.filter(isBridgeSite);
  const now = Date.now();
  for (const job of jobs.values()) {
    // İstemci çökerse kira süresi dolunca iş yeniden alınabilir.
    if ((!job.claimed || now - job.claimedAt > config.bridgeLeaseMs) &&
        job.userId === userId && allowedSites.includes(job.site)) {
      job.claimed = true;
      job.claimedAt = now;
      return {
        id: job.id,
        site: job.site,
        prompt: job.prompt,
        repo: job.ctx.repo,
        topic: job.ctx.topic,
      };
    }
  }
  return null;
}

export function pushBridge(userId: string, id: string, text: string, error?: string): boolean {
  const job = jobs.get(id);
  if (!job || job.userId !== userId || !job.claimed) return false;
  if (typeof text !== 'string' || text.length > 100000) return false;
  if (error !== undefined && (typeof error !== 'string' || error.length > 2000)) return false;

  clearTimeout(job.timer);
  jobs.delete(id);
  if (error) job.reject(new Error(error));
  else if (text.trim()) job.resolve(text);
  else job.reject(new Error('Chrome eklentisi boş yanıt döndürdü'));
  return true;
}

export function closeBridge() {
  for (const job of jobs.values()) {
    clearTimeout(job.timer);
    job.reject(new Error('Dev Platform sunucusu kapatılıyor; görevi yeniden gönderin.'));
  }
  jobs.clear();
  heartbeats.clear();
}

export const pendingBridge = () => jobs.size;
