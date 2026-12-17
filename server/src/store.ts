// Kalıcı depo (JSON dosyası). Sohbetler/görevler SUNUCUDA saklanır; kapatmak silmez, sadece DELETE siler.
// Üretimde PostgreSQL ile değiştir (fonksiyon arayüzü aynı kalır).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { Chat, ChatMsg, Message, Task, TaskEvent, User } from './types.js';

interface DB { chats: Record<string, Chat>; tasks: Record<string, Task>; users: Record<string, User> }
const file = path.join(config.dataDir, 'db.json');
let db: DB = { chats: {}, tasks: {}, users: {} };
if (fs.existsSync(file)) db = { ...db, ...JSON.parse(fs.readFileSync(file, 'utf8')) };

let timer: NodeJS.Timeout | null = null;

function writeDatabase() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(db), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
}

function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    writeDatabase();
  }, 200);
}

export function flushStore() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  writeDatabase();
}
const now = () => new Date().toISOString();

export function upsertUser(email: string, name: string): User {
  let u = Object.values(db.users).find(x => x.email === email);
  if (!u) { u = { id: randomUUID(), email, name, createdAt: now() }; db.users[u.id] = u; save(); }
  return u;
}

export function upsertGoogleUser(googleSub: string, email: string, name: string, hostedDomain?: string): User {
  if (typeof googleSub !== 'string' || !googleSub.trim() || googleSub.length > 255) {
    throw new Error('Geçerli Google hesap kimliği gerekli.');
  }
  const normalizedEmail = email.trim().toLowerCase();
  let user = Object.values(db.users).find(item => item.googleSub === googleSub);
  if (user) {
    if (user.email !== normalizedEmail || user.name !== name) {
      user.email = normalizedEmail;
      user.name = name;
      save();
    }
    return user;
  }

  // Migrate legacy email-based accounts only when Google is authoritative
  // for the address (Gmail or a verified Workspace hosted domain).
  const isGmail = normalizedEmail.endsWith('@gmail.com');
  const workspaceDomain = typeof hostedDomain === 'string' ? hostedDomain.trim().toLowerCase() : '';
  const isWorkspaceAddress = !!workspaceDomain && normalizedEmail.endsWith('@' + workspaceDomain);
  const legacy = isGmail || isWorkspaceAddress
    ? Object.values(db.users).find(item => item.email.toLowerCase() === normalizedEmail && !item.googleSub)
    : undefined;
  if (legacy) {
    legacy.googleSub = googleSub;
    legacy.name = name;
    save();
    return legacy;
  }

  user = { id: randomUUID(), email: normalizedEmail, name, googleSub, createdAt: now() };
  db.users[user.id] = user;
  save();
  return user;
}
export function linkGoogleAccount(userId: string, googleSub: string, email: string, name: string): User {
  const user = db.users[userId];
  if (!user) throw new Error('Dev Platform hesabı bulunamadı.');
  if (typeof googleSub !== 'string' || !googleSub.trim() || googleSub.length > 255) {
    throw new Error('Geçerli Google hesap kimliği gerekli.');
  }
  const linkedElsewhere = Object.values(db.users).find(item =>
    item.googleSub === googleSub && item.id !== userId
  );
  if (linkedElsewhere) {
    throw new Error('Bu Google hesabı başka bir Dev Platform hesabına bağlı.');
  }
  if (user.googleSub && user.googleSub !== googleSub) {
    throw new Error('Bu Dev Platform hesabına zaten başka bir Google hesabı bağlı.');
  }

  user.googleSub = googleSub;
  user.email = email.trim().toLowerCase();
  user.name = name;
  save();
  return user;
}

export const getUser = (id: string) => db.users[id];

export function createChat(userId: string, title?: string, repo?: string): Chat {
  const c: Chat = { id: randomUUID(), userId, title: title ?? 'Yeni sohbet', repo, messages: [], createdAt: now(), updatedAt: now() };
  db.chats[c.id] = c; save(); return c;
}
export const getChat = (id: string) => db.chats[id];
export const listChats = (userId: string) =>
  Object.values(db.chats).filter(c => c.userId === userId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export function deleteChat(id: string) {
  delete db.chats[id];
  for (const t of Object.values(db.tasks)) if (t.chatId === id) delete db.tasks[t.id];
  save();
}
export function addMessage(c: Chat, m: ChatMsg & { provider?: string }): Message {
  const msg: Message = { id: randomUUID(), createdAt: now(), ...m };
  c.messages.push(msg); c.updatedAt = now(); save(); return msg;
}

export function createTask(t: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'events'>): Task {
  const task: Task = {
    ...t,
    events: [],
    id: randomUUID(),
    status: 'queued',
    createdAt: now(),
    updatedAt: now(),
  };
  db.tasks[task.id] = task; save(); return task;
}

export function addTaskEvent(
  task: Task,
  event: Omit<TaskEvent, 'id' | 'sequence' | 'createdAt'>,
): TaskEvent {
  const events = task.events ?? (task.events = []);
  const value: TaskEvent = {
    ...event,
    id: randomUUID(),
    sequence: (events.at(-1)?.sequence ?? 0) + 1,
    createdAt: now(),
  };
  events.push(value);
  // Keep the persistent event timeline bounded; recent messages remain available.
  if (events.length > 500) events.splice(0, events.length - 500);
  saveTask(task);
  return value;
}
export const getTask = (id: string) => db.tasks[id];
export const findTaskByClientRequest = (userId: string, chatId: string, clientRequestId: string) =>
  Object.values(db.tasks).find(task => task.userId === userId && task.chatId === chatId && task.clientRequestId === clientRequestId);
export const allTasks = () => Object.values(db.tasks);
export const tasksOfChat = (chatId: string) => allTasks().filter(t => t.chatId === chatId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
export function saveTask(t: Task) { t.updatedAt = now(); save(); }
