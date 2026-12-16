// Chrome eklentisi köprüsü. İşler kullanıcı + Chrome profil/hesap bağlantısı + site bazında ayrılır.
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { Ctx } from './types.js';

export const BRIDGE_SITES = ['chatgpt', 'claude', 'gemini', 'deepseek'] as const;
export type BridgeSite = typeof BRIDGE_SITES[number];
export const isBridgeSite = (value: unknown): value is BridgeSite =>
  typeof value === 'string' && (BRIDGE_SITES as readonly string[]).includes(value);

interface BridgeInstance {
  userId: string;
  instanceId: string;
  label: string;
  sites: Set<BridgeSite>;
  lastSeen: number;
}
interface Job {
  id: string;
  userId: string;
  instanceId: string;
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
const completedJobs = new Map<string, { userId: string; instanceId: string; expiresAt: number }>();
const instances = new Map<string, BridgeInstance>();
const COMPLETED_RETRY_MS = 2 * 60 * 1000;
const instanceKey = (userId: string, instanceId: string) => `${userId}:${instanceId}`;
const ONLINE_MS = 90000;

export function touchBridge(userId: string, instanceId: string, label: string, sites: string[]) {
  if (!userId || !/^(legacy|[a-f0-9-]{36})$/i.test(instanceId) || !Array.isArray(sites)) return;
  const now = Date.now();
  const key = instanceKey(userId, instanceId);
  let instance = instances.get(key);
  if (!instance) {
    instance = { userId, instanceId, label: label.slice(0, 80), sites: new Set(), lastSeen: now };
    instances.set(key, instance);
  }
  instance.label = label.slice(0, 80) || 'Chrome bağlantısı';
  instance.sites = new Set(sites.filter(isBridgeSite));
  instance.lastSeen = now;
}

export function listBridgeInstances(userId: string) {
  const now = Date.now();
  const result: { instanceId: string; label: string; sites: BridgeSite[]; lastSeen: number }[] = [];
  for (const [key, instance] of instances) {
    if (now - instance.lastSeen >= ONLINE_MS) {
      instances.delete(key);
      continue;
    }
    if (instance.userId === userId) {
      result.push({
        instanceId: instance.instanceId,
        label: instance.label,
        sites: [...instance.sites],
        lastSeen: instance.lastSeen,
      });
    }
  }
  return result;
}

export function isBridgeConnected(userId: string, site: string, instanceId?: string) {
  if (!isBridgeSite(site)) return false;
  const matches = listBridgeInstances(userId);
  return matches.some(instance => instance.sites.includes(site) &&
    (instanceId === undefined || instance.instanceId === instanceId));
}

export function submitBridge(userId: string, site: string, prompt: string, ctx: Ctx, instanceId = 'legacy'): Promise<string> {
  if (!userId || !isBridgeSite(site) || !/^(legacy|[a-f0-9-]{36})$/i.test(instanceId)) {
    return Promise.reject(new Error('Geçersiz Chrome köprü kullanıcısı, hesabı veya sağlayıcısı'));
  }
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 30000) {
    return Promise.reject(new Error('Chrome köprü mesajı boş olamaz ve 30.000 karakteri aşamaz'));
  }

  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      jobs.delete(id);
      reject(new Error(`Eklenti ${site} hesabı için ${Math.round(config.bridgeTimeoutMs / 1000)} sn içinde cevap vermedi. Doğru Chrome profilinde eklenti açık ve AI sitesinde oturum açık mı?`));
    }, config.bridgeTimeoutMs);
    jobs.set(id, { id, userId, instanceId, site, prompt, ctx, claimed: false, claimedAt: 0, resolve, reject, timer });
  });
}

export function pullBridge(userId: string, instanceId: string, sites: string[]) {
  const allowedSites = sites.filter(isBridgeSite);
  const now = Date.now();

  // One AI tab can process only one prompt at a time. Do not lease another
  // prompt for the same site/profile until its current prompt is completed or
  // its lease expires. Different sites can still be delivered concurrently.
  const busySites = new Set<BridgeSite>();
  for (const job of jobs.values()) {
    if (job.userId === userId && job.instanceId === instanceId &&
        job.claimed && now - job.claimedAt <= config.bridgeLeaseMs) {
      busySites.add(job.site);
    }
  }

  for (const job of jobs.values()) {
    if ((!job.claimed || now - job.claimedAt > config.bridgeLeaseMs) &&
        job.userId === userId && job.instanceId === instanceId &&
        allowedSites.includes(job.site) && !busySites.has(job.site)) {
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

export function pushBridge(userId: string, instanceId: string, id: string, text: string, error?: string): boolean {
  const now = Date.now();
  for (const [completedId, completed] of completedJobs) {
    if (completed.expiresAt <= now) completedJobs.delete(completedId);
  }
  const job = jobs.get(id);
  if (!job) {
    // A retry after a successful push is harmless (for example, if the
    // network dropped the first HTTP response after the server accepted it).
    const completed = completedJobs.get(id);
    if (completed && completed.expiresAt > Date.now()) {
      return completed.userId === userId && completed.instanceId === instanceId;
    }
    completedJobs.delete(id);
    return false;
  }
  if (job.userId !== userId || job.instanceId !== instanceId || !job.claimed) return false;
  if (typeof text !== 'string' || text.length > 100000) return false;
  if (error !== undefined && (typeof error !== 'string' || error.length > 2000)) return false;

  clearTimeout(job.timer);
  jobs.delete(id);
  completedJobs.set(id, { userId, instanceId, expiresAt: Date.now() + COMPLETED_RETRY_MS });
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
  completedJobs.clear();
  instances.clear();
}

export const pendingBridge = () => jobs.size;
