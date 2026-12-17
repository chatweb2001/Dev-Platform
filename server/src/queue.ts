// Görev kuyruğu: görevler SUNUCUDA çalışır; sekme/uygulama kapansa da devam eder, bitince sonuç sohbete yazılır.
// Sunucu yeniden başlarsa tamamlanmamış görevler kuyruğa geri alınır.
import { parseChanges } from './changes.js';
import { config } from './config.js';
import { commitFiles, fileUrl, getAccess, getFile, getTree } from './github.js';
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

const CONTEXT_EXTENSIONS = new Set([
  '.md', '.mdx', '.txt', '.json', '.jsonc', '.yaml', '.yml', '.toml',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.scss', '.html',
  '.py', '.go', '.rs', '.java', '.cs', '.php', '.rb', '.vue', '.svelte',
  '.sql', '.sh',
]);
const CONTEXT_IGNORED_DIRS = new Set([
  '.git', '.next', '.turbo', 'node_modules', 'vendor', 'dist', 'build',
  'coverage', 'out', 'target', 'generated', 'public', 'assets',
]);
const CONTEXT_IGNORED_FILES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb',
  'composer.lock', 'poetry.lock', 'cargo.lock', 'go.sum',
]);

export interface SharedContextFile { path: string; size: number }

/**
 * Select a small, source-only project snapshot for invited AI contributors.
 * GitHub's tree endpoint already removes common secret paths; this adds
 * dependency/build/binary filtering and strict file/count budgets.
 */
export function selectSharedContextFiles(
  tree: SharedContextFile[], limit = 16, maxBytes = 60000,
): string[] {
  const candidates = tree.flatMap(file => {
    const path = file.path;
    const parts = path.split('/');
    const base = parts.at(-1)?.toLowerCase() ?? '';
    const extension = base.includes('.') ? base.slice(base.lastIndexOf('.')) : '';
    const size = Number(file.size);
    if (!path || !Number.isFinite(size) || size < 0 || size > 24000 ||
        CONTEXT_IGNORED_FILES.has(base) ||
        !CONTEXT_EXTENSIONS.has(extension) ||
        parts.slice(0, -1).some(part => CONTEXT_IGNORED_DIRS.has(part.toLowerCase())) ||
        base.endsWith('.min.js') || base.endsWith('.map')) return [];
    let rank = 5;
    if (/^(readme|contributing|architecture|project)\.(md|mdx|txt)$/.test(base)) rank = 0;
    else if (parts.length === 1 && /^(package\.json|pyproject\.toml|cargo\.toml|go\.mod|composer\.json|pom\.xml)$/.test(base)) rank = 1;
    else if (parts.length === 1 && /^(tsconfig[^/]*\.json|vite\.config\.[cm]?[jt]s|next\.config\.[cm]?[jt]s|webpack\.config\.[cm]?[jt]s)$/.test(base)) rank = 2;
    else if (/^(index|main|app|server|client)\.[^.]+$/.test(base)) rank = 3;
    else if (parts[0]?.toLowerCase() === 'src' || parts[0]?.toLowerCase() === 'extension') rank = 4;
    return [{ path, size, rank, depth: parts.length }];
  }).sort((a, b) => a.rank - b.rank || a.depth - b.depth || a.path.localeCompare(b.path));

  const selected: string[] = [];
  let totalBytes = 0;
  for (const file of candidates) {
    if (selected.length >= Math.max(0, Math.min(30, limit))) break;
    if (totalBytes + file.size > Math.max(0, maxBytes)) continue;
    selected.push(file.path);
    totalBytes += file.size;
  }
  return selected;
}

async function buildContext(t: Task): Promise<string> {
  if (!t.repo) return '';
  const [o, r] = t.repo.split('/');
  const access = await getAccess(o, r, t.userId);
  const branch = t.branch ?? access.defaultBranch;
  let paths = (t.files ?? []).slice(0, 30);

  // Invited members use the project owner's GitHub authorization to read a
  // bounded source snapshot. Their own AI session receives the code as task
  // context; no GitHub token is exposed to the member or browser AI.
  const isSharedInviteTask = !!t.shareId && !t.shareId.startsWith('owner:');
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
