// Görev kuyruğu: görevler SUNUCUDA çalışır; sekme/uygulama kapansa da devam eder, bitince sonuç sohbete yazılır.
// Sunucu yeniden başlarsa tamamlanmamış görevler kuyruğa geri alınır.
import { parseChanges } from './changes.js';
import { config } from './config.js';
import { commitFiles, fileUrl, getAccess, getFile, getTree } from './github.js';
import { selectSharedContextFiles } from './context-files.js';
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
  if (!t.repo) return '';
  const isSharedInviteTask = !!t.shareId && !t.shareId.startsWith('owner:');
  if (!t.files?.length && !isSharedInviteTask) return '';
  const [o, r] = t.repo.split('/');
  const access = await getAccess(o, r, t.userId);
  const branch = t.branch ?? access.defaultBranch;
  let paths = (t.files ?? []).slice(0, 30);

  // Invited members use the project owner's GitHub authorization to read a
  // bounded source snapshot. Their own AI session receives the code as task
  // context; no GitHub token is exposed to the member or browser AI.
  if (!paths.length && isSharedInviteTask) {
    const tree = await getTree(o, r, branch, t.userId);
    paths = selectSharedContextFiles(tree);
  }
  if (!paths.length) return '';

  let out = '', total = 0;
  for (const p of paths) {
    try {
      const f = await getFile(o, r, p, branch, t.userId);
      const bytes = Buffer.byteLength(f.content, 'utf8');
      if (total + bytes > 60000) continue;
      total += bytes;
      out += `\n--- ${p} ---\n${f.content}\n`;
    } catch { /* dosya yoksa atla */ }
  }
  return out ? `Projedeki mevcut dosyalar (${t.repo}, dal: ${branch}):${out}` : '';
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
