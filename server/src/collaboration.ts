import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { Mode } from './types.js';

export type SharePermission = 'view' | 'chat' | 'ai';
export type PermissionEffect = 'once' | 'always' | 'deny';
export interface PermissionChoice { id: string; label: string; effect: PermissionEffect }
export interface RoomMessage {
  id: string; sequence: number; chatId: string; senderId: string;
  senderName: string; senderRole: 'owner' | 'guest' | 'system' | 'ai';
  content: string; createdAt: string;
}
export interface ChatShare {
  id: string; chatId: string; ownerId: string; tokenHash: string;
  label: string; permissions: SharePermission[]; createdAt: string;
  expiresAt: string; revokedAt?: string;
  members?: { userId: string; name: string; joinedAt: string }[];
}
export interface AiPermissionRequest {
  id: string; chatId: string; ownerId: string; shareId: string;
  requesterId: string; requesterName: string; prompt: string; question: string; providers: string[];
  mode: Mode; manager?: string; subtasks?: { provider: string; prompt: string }[];
  capability: string; edit: boolean; autoCommit: boolean;
  choices: PermissionChoice[];
  status: 'pending' | 'approved' | 'denied'; selectedChoiceId?: string;
  createdAt: string; decidedAt?: string; taskId?: string;
}
interface Grant { shareId: string; capability: string; createdAt: string }
interface CollaborationDB {
  shares: Record<string, ChatShare>;
  messages: Record<string, RoomMessage[]>;
  permissions: Record<string, AiPermissionRequest>;
  grants: Grant[];
}

const file = path.join(config.dataDir, 'collaboration.json');
let db: CollaborationDB = { shares: {}, messages: {}, permissions: {}, grants: [] };
try {
  if (fs.existsSync(file)) db = { ...db, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
} catch {
  throw new Error('collaboration.json okunamadı; bozuk dosyayı yedekleyip geri yüklemeden üzerine yazma.');
}
function persist() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(db), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
}
const now = () => new Date().toISOString();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const DEFAULT_CHOICES: PermissionChoice[] = [
  { id: 'once', label: 'Bir defalık izin ver', effect: 'once' },
  { id: 'always', label: 'Her zaman izin ver', effect: 'always' },
  { id: 'deny', label: 'Reddet', effect: 'deny' },
];

export function createChatShare(input: {
  chatId: string; ownerId: string; label?: string;
  permissions?: SharePermission[]; expiresInHours?: number;
}) {
  const allowed = new Set<SharePermission>(['view', 'chat', 'ai']);
  const permissions: SharePermission[] = [...new Set<SharePermission>(input.permissions ?? ['view', 'chat'])];
  if (!permissions.length || permissions.some(p => !allowed.has(p))) throw new Error('Paylaşım izinleri geçersiz.');
  if (!permissions.includes('view')) permissions.unshift('view');
  const hours = input.expiresInHours ?? 168;
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > 720) throw new Error('Bağlantı süresi 1-720 saat arasında olmalı.');
  const token = randomBytes(32).toString('base64url');
  const share: ChatShare = {
    id: randomUUID(), chatId: input.chatId, ownerId: input.ownerId,
    tokenHash: hash(token),
    label: (input.label ?? 'Proje davet bağlantısı').trim().slice(0, 80) || 'Proje davet bağlantısı',
    permissions, createdAt: now(),
    expiresAt: new Date(Date.now() + hours * 3600000).toISOString(),
    members: [],
  };
  db.shares[share.id] = share;
  persist();
  return { share: publicShare(share), token };
}
function publicShare(share: ChatShare) {
  return {
    id: share.id, chatId: share.chatId, label: share.label,
    permissions: [...share.permissions], createdAt: share.createdAt,
    expiresAt: share.expiresAt, revoked: !!share.revokedAt,
  };
}
export function resolveChatShare(token: string): ChatShare | null {
  if (typeof token !== 'string' || token.length < 32 || token.length > 200) return null;
  const digest = hash(token);
  const share = Object.values(db.shares).find(item => item.tokenHash === digest);
  if (!share || share.revokedAt || Date.parse(share.expiresAt) <= Date.now()) return null;
  return share;
}
export function listChatShares(chatId: string, ownerId: string) {
  return Object.values(db.shares)
    .filter(s => s.chatId === chatId && s.ownerId === ownerId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(publicShare);
}
export function joinChatShare(token: string, userId: string, name: string) {
  const share = resolveChatShare(token);
  if (!share || !share.permissions.includes('ai') || !userId || userId === share.ownerId) return null;
  const cleanName = name.trim().slice(0, 80) || 'Katılımcı';
  share.members ??= [];
  let member = share.members.find(item => item.userId === userId);
  if (!member) {
    if (share.members.length >= 30) throw new Error('Bu davet bağlantısındaki katılımcı sınırına ulaşıldı.');
    member = { userId, name: cleanName, joinedAt: now() };
    share.members.push(member);
  } else {
    member.name = cleanName;
  }
  persist();
  return { userId: member.userId, name: member.name, joinedAt: member.joinedAt };
}
export function listShareMembers(shareId: string) {
  const share = db.shares[shareId];
  if (!share || share.revokedAt || Date.parse(share.expiresAt) <= Date.now()) return [];
  return [...(share.members ?? [])];
}
export function isShareMember(shareId: string, userId: string) {
  const share = db.shares[shareId];
  return !!share && !share.revokedAt && Date.parse(share.expiresAt) > Date.now() &&
    (share.members ?? []).some(member => member.userId === userId);
}

export function revokeChatShare(chatId: string, ownerId: string, shareId: string) {
  const share = db.shares[shareId];
  if (!share || share.chatId !== chatId || share.ownerId !== ownerId || share.revokedAt) return false;
  share.revokedAt = now();
  persist();
  return true;
}
export function addRoomMessage(input: Omit<RoomMessage, 'id' | 'sequence' | 'createdAt'>) {
  if (!input.content.trim() || input.content.length > 12000) throw new Error('Mesaj boş olamaz ve 12.000 karakteri aşamaz.');
  const messages = db.messages[input.chatId] ?? (db.messages[input.chatId] = []);
  const message: RoomMessage = {
    ...input, id: randomUUID(), sequence: (messages.at(-1)?.sequence ?? 0) + 1,
    createdAt: now(),
  };
  messages.push(message);
  if (messages.length > 1000) messages.splice(0, messages.length - 1000);
  persist();
  return message;
}
export function listRoomMessages(chatId: string, after = 0) {
  return (db.messages[chatId] ?? []).filter(m => m.sequence > after);
}
export function createAiPermissionRequest(input: {
  chatId: string; ownerId: string; shareId: string; requesterId: string;
  requesterName: string; prompt: string; question?: string; providers: string[]; mode: Mode;
  manager?: string; subtasks?: { provider: string; prompt: string }[];
  capability: string; edit?: boolean; autoCommit?: boolean; choices?: PermissionChoice[];
}) {
  const choices = input.choices?.length ? input.choices : DEFAULT_CHOICES;
  if (choices.length < 1 || choices.length > 12 ||
      new Set(choices.map(c => c.id)).size !== choices.length ||
      choices.some(c => !/^[a-z0-9_-]{1,32}$/.test(c.id) ||
        typeof c.label !== 'string' || !c.label.trim() || c.label.length > 240 ||
        !(['once', 'always', 'deny'] as string[]).includes(c.effect))) {
    throw new Error('İzin seçenekleri geçersiz. 1-12 adet benzersiz seçenek gerekli.');
  }
  const request: AiPermissionRequest = {
    id: randomUUID(), chatId: input.chatId, ownerId: input.ownerId,
    shareId: input.shareId, requesterId: input.requesterId,
    requesterName: input.requesterName.slice(0, 80), prompt: input.prompt.trim(),
    question: (input.question ?? input.prompt).trim().slice(0, 4000),
    providers: [...input.providers], mode: input.mode, manager: input.manager,
    subtasks: input.subtasks?.map(s => ({ ...s })), capability: input.capability,
    edit: input.edit === true, autoCommit: input.autoCommit === true,
    choices: choices.map(c => ({ ...c })),
    status: 'pending', createdAt: now(),
  };
  db.permissions[request.id] = request;
  persist();
  return request;
}
export function getAiPermissionRequest(id: string) { return db.permissions[id]; }
export function listAiPermissionRequests(chatId: string) {
  return Object.values(db.permissions)
    .filter(r => r.chatId === chatId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function listSharePermissionRequests(chatId: string, shareId: string) {
  return listAiPermissionRequests(chatId).filter(r => r.shareId === shareId);
}
export function hasPermanentAiGrant(shareId: string, capability = 'ai.run') {
  return db.grants.some(g => g.shareId === shareId && g.capability === capability);
}
export function grantPermanentAiAccess(shareId: string, capability = 'ai.run') {
  if (!hasPermanentAiGrant(shareId, capability)) {
    db.grants.push({ shareId, capability, createdAt: now() });
    persist();
  }
}
export function decideAiPermissionRequest(
  id: string, chatId: string, ownerId: string, choiceId: string,
) {
  const request = db.permissions[id];
  if (!request || request.chatId !== chatId || request.ownerId !== ownerId || request.status !== 'pending') return null;
  const choice = request.choices.find(c => c.id === choiceId);
  if (!choice) return null;
  request.selectedChoiceId = choice.id;
  request.status = choice.effect === 'deny' ? 'denied' : 'approved';
  request.decidedAt = now();
  if (choice.effect === 'always') grantPermanentAiAccess(request.shareId, request.capability);
  persist();
  return { request, effect: choice.effect };
}
export function attachPermissionTask(id: string, taskId: string) {
  const request = db.permissions[id];
  if (!request) return false;
  request.taskId = taskId;
  persist();
  return true;
}
