// Chrome eklentisi köprüsü (API'si olmayan siteler: ChatGPT, Claude.ai, Gemini web, DeepSeek...).
// İş KULLANICIYA aittir: yalnızca o kullanıcının eklentisi alabilir.
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { Ctx } from './types.js';

interface Job {
  id: string; userId: string; site: string; prompt: string; ctx: Ctx; claimed: boolean;
  resolve: (t: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout;
}
const jobs = new Map<string, Job>();

export function submitBridge(userId: string, site: string, prompt: string, ctx: Ctx): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      jobs.delete(id);
      reject(new Error(`Eklenti ${site} için ${config.bridgeTimeoutMs / 1000} sn içinde cevap vermedi (eklenti açık ve giriş yapılmış mı?)`));
    }, config.bridgeTimeoutMs);
    jobs.set(id, { id, userId, site, prompt, ctx, claimed: false, resolve, reject, timer });
  });
}

export function pullBridge(userId: string, sites: string[]) {
  for (const j of jobs.values()) {
    if (!j.claimed && j.userId === userId && sites.includes(j.site)) {
      j.claimed = true;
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
