// Görev kuyruğu: görevler SUNUCUDA çalışır; sekme/uygulama kapansa da devam eder, bitince sonuç sohbete yazılır.
// Sunucu yeniden başlarsa tamamlanmamış görevler kuyruğa geri alınır.
import { parseChanges } from './changes.js';
import { config } from './config.js';
import { commitFiles, fileUrl, getAccess, getFile } from './github.js';
import { runMode, setExtra } from './modes.js';
import { addMessage, addTaskEvent, allTasks, getChat, getTask, saveTask } from './store.js';
import type { Task } from './types.js';

const q: string[] = [];
const queued = new Set<string>();
const running = new Set<string>();
let active = 0;

export function enqueue(id: string) {
  if (queued.has(id) || running.has(id)) return;
  queued.add(id);
  q.push(id);
  pump();
}
function pump() {
  while (active < config.concurrency && q.length) {
    const id = q.shift()!;
    queued.delete(id);
    if (running.has(id)) continue;
    running.add(id);
    active++;
    runTask(id).catch(error => {
      const task = getTask(id);
      if (task) {
        task.status = 'failed';
        task.error = (error as Error).message || 'Beklenmeyen görev kuyruğu hatası.';
        saveTask(task);
      }
    }).finally(() => {
      running.delete(id);
      active--;
      pump();
    });
  }
}

async function buildContext(t: Task): Promise<string> {
  if (!t.repo || !t.files?.length) return '';
  const [o, r] = t.repo.split('/');
  const branch = t.branch ?? (await getAccess(o, r, t.userId)).defaultBranch;
  let out = '', total = 0;
  for (const p of t.files.slice(0, 30)) {
    try {
      const f = await getFile(o, r, p, branch, t.userId);
      if (total + f.content.length > 60000) break;
      total += f.content.length; out += `\n--- ${p} ---\n${f.content}\n`;
    } catch { /* dosya yoksa atla */ }
  }
  return out ? `Projedeki mevcut dosyalar (${t.repo}):${out}` : '';
}

// Yapay zekânın ürettiği dosya değişikliklerini GitHub'a aktar (yetki yoksa sadece görüntüleme bağlantıları)
async function applyResult(t: Task) {
  t.changes = parseChanges(t.result ?? '');
  if (!t.changes.length || !t.repo) return;
  const [o, r] = t.repo.split('/');
  const acc = await getAccess(o, r, t.userId);
  const branch = t.branch ?? acc.defaultBranch;
  t.readOnly = !acc.canWrite;
  if (t.autoCommit && acc.canWrite) {
    const res = await commitFiles(o, r, branch, `Dev-Platform: ${t.prompt.slice(0, 60).replace(/\n/g, ' ')}`,
      t.changes.map(c => ({ path: c.path, content: c.action === 'delete' ? null : c.content })), t.userId);
    t.commit = res.url;
  } else {
    t.viewLinks = t.changes.map(c => fileUrl(o, r, branch, c.path));
  }
}

async function runTask(id: string) {
  const t = getTask(id);
  if (!t) return;
  t.status = 'running'; saveTask(t);
  const chat = getChat(t.chatId);
  const past = chat ? chat.messages.slice(Math.max(0, t.historyLen - 20), t.historyLen) : [];
  try {
    setExtra(t, await buildContext(t));
    t.result = await runMode(t, past.map(m => ({ role: m.role, content: m.content })));
    if (t.waitingForPermission) {
      t.status = 'waiting_permission';
      if (chat) addMessage(chat, {
        role: 'assistant',
        content: t.result,
        provider: 'İzin bekleniyor',
      });
      saveTask(t);
      return;
    }
    t.status = 'done';
    if (t.edit || t.autoCommit) {
      try { await applyResult(t); } catch (e) { t.error = `GitHub aktarımı başarısız: ${(e as Error).message}`; }
    }
    if (chat) addMessage(chat, {
      role: 'assistant',
      content: t.result,
      provider: t.mode === 'manager' ? `Yönetici: ${t.manager ?? t.providers[0]}` : t.providers.join(', '),
    });
    addTaskEvent(t, {
      kind: 'status',
      senderId: 'system',
      senderLabel: 'Dev Platform',
      senderRole: 'system',
      scope: 'task',
      content: 'Görev tamamlandı.',
    });
  } catch (e) {
    t.status = 'failed'; t.error = (e as Error).message;
    addTaskEvent(t, {
      kind: 'status',
      senderId: 'system',
      senderLabel: 'Dev Platform',
      senderRole: 'system',
      scope: 'task',
      content: `Görev başarısız: ${t.error}`,
    });
  }
  saveTask(t);
}

export function resumeUnfinished() {
  for (const t of allTasks()) if (t.status === 'queued' || t.status === 'running') { t.status = 'queued'; enqueue(t.id); }
}
