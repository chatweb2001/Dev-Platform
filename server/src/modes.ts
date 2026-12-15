// 4 çalışma modu:
//  single  : tek yapay zekâ
//  team    : hepsi aynı görevde birlikte, sonuçlar birleştirilir
//  split   : her yapay zekâya farklı görev
//  manager : biri planlar ve dağıtır, diğerleri uygular, yönetici toplar
import { randomUUID } from 'node:crypto';
import { FILE_PROTOCOL } from './changes.js';
import { getProvider } from './providers.js';
import { saveTask } from './store.js';
import type { ChatMsg, SubTask, Task } from './types.js';

const extras = new WeakMap<Task, string>();
export const setExtra = (t: Task, s: string) => { extras.set(t, s); };
const mk = (provider: string, prompt: string): SubTask => ({ id: randomUUID(), provider, prompt, status: 'queued' });

async function ask(t: Task, provider: string, prompt: string, history: ChatMsg[]): Promise<string> {
  const p = getProvider(provider, t.userId);
  if (!p) throw new Error(`Bilinmeyen sağlayıcı: ${provider}`);
  const full = [extras.get(t), prompt, t.edit || t.autoCommit ? FILE_PROTOCOL : ''].filter(Boolean).join('\n\n');
  return p.complete([...history, { role: 'user', content: full }], { repo: t.repo, topic: t.topic, userId: t.userId });
}

async function runSub(t: Task, s: SubTask, history: ChatMsg[]) {
  s.status = 'running'; saveTask(t);
  try { s.result = await ask(t, s.provider, s.prompt, history); s.status = 'done'; }
  catch (e) { s.status = 'failed'; s.error = (e as Error).message; }
  saveTask(t);
}

const combine = (subs: SubTask[]) =>
  subs.map(s => `### ${s.provider}\n${s.status === 'done' ? s.result : `(hata: ${s.error})`}`).join('\n\n');

export async function runMode(t: Task, history: ChatMsg[]): Promise<string> {
  switch (t.mode) {
    case 'single': {
      const s = mk(t.providers[0], t.prompt); t.subtasks = [s];
      await runSub(t, s, history);
      if (s.status !== 'done') throw new Error(s.error);
      return s.result!;
    }
    case 'team': {
      t.subtasks = t.providers.map(p => mk(p, t.prompt));
      await Promise.all(t.subtasks.map(s => runSub(t, s, history)));
      const ok = t.subtasks.filter(s => s.status === 'done');
      if (!ok.length) throw new Error(t.subtasks.map(s => s.error).join(' | '));
      if (ok.length === 1) return ok[0].result!;
      return ask(t, ok[0].provider,
        `Aşağıdaki cevapları tek, tutarlı ve eksiksiz bir cevapta birleştir.\n\nGörev: ${t.prompt}\n\n${combine(ok)}`, []);
    }
    case 'split': {
      await Promise.all(t.subtasks.map(s => runSub(t, s, history)));
      if (t.subtasks.every(s => s.status === 'failed')) throw new Error(t.subtasks.map(s => s.error).join(' | '));
      return combine(t.subtasks);
    }
    case 'manager': {
      const boss = t.manager ?? t.providers[0];
      let workers = t.providers.filter(p => p !== boss);
      if (!workers.length) workers = [boss];
      const plan = await ask(t, boss,
        `Sen proje yöneticisisin. Görev: ${t.prompt}\nÇalışanlar: ${workers.join(', ')}\n` +
        `Görevi çalışanlara böl. SADECE JSON dizi döndür: [{"provider":"<çalışan>","prompt":"<onun görevi>"}]`, []);
      t.subtasks = parsePlan(plan, workers, t.prompt).map(x => mk(x.provider, x.prompt));
      saveTask(t);
      await Promise.all(t.subtasks.map(s => runSub(t, s, [])));
      return ask(t, boss,
        `Çalışanların sonuçlarını incele, eksikleri düzelt ve nihai cevabı yaz.\n\nGörev: ${t.prompt}\n\n${combine(t.subtasks)}`, []);
    }
  }
}

function parsePlan(text: string, workers: string[], fallbackPrompt: string) {
  try {
    const a = text.indexOf('['), b = text.lastIndexOf(']');
    const arr = JSON.parse(text.slice(a, b + 1)) as { provider: string; prompt: string }[];
    const ok = arr.filter(x => workers.includes(x.provider) && x.prompt);
    if (ok.length) return ok;
  } catch { /* plan okunamadı */ }
  return workers.map(provider => ({ provider, prompt: fallbackPrompt }));
}
