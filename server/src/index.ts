import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { signOAuthState, signToken, verifyGoogle, verifyOAuthState, verifyToken } from './auth.js';
import { BRIDGE_SITES, closeBridge, isBridgeSite, pendingBridge, pullBridge, pushBridge, touchBridge } from './bridge.js';
import { rateLimit } from './rate-limit.js';
import { config } from './config.js';
import { commitFiles, fileUrl, getAccess, getFile, getTree, githubProfile } from './github.js';
import { firstApiProvider, listProviders } from './providers.js';
import { AI_PROVIDERS, createAiAccount, deleteAiAccount, isAiProvider, listAiAccounts } from './ai-credentials.js';
import { listProviderPlugins } from './provider-plugins.js';
import { enqueue, resumeUnfinished } from './queue.js';
import { addMessage, createChat, createTask, deleteChat, findTaskByClientRequest, flushStore, getChat, getTask, getUser, listChats, tasksOfChat, upsertUser } from './store.js';
import type { Chat, Mode } from './types.js';
import { removeGithubToken, saveGithubToken } from './credentials.js';
import {
  addRoomMessage, attachPermissionTask, createAiPermissionRequest, createChatShare,
  decideAiPermissionRequest, getAiPermissionRequest, hasPermanentAiGrant,
  listAiPermissionRequests, listChatShares, listRoomMessages, listSharePermissionRequests,
  resolveChatShare, revokeChatShare, joinChatShare, listShareMembers,
} from './collaboration.js';

const app = Fastify({ logger: true, bodyLimit: 2 * 1024 * 1024 });
await app.register(cors, {
  origin(origin, callback) {
    const isConfiguredWebOrigin = !!origin && config.webOrigins.includes(origin);
    const isChromeExtension = !!origin && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    callback(null, !origin || isConfiguredWebOrigin || isChromeExtension);
  },
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['authorization', 'content-type'],
});

const safe = /^[\w.-]+$/;
const repoRe = /^[\w.-]+\/[\w.-]+$/;
const uid = (req: any) => req.uid as string;
const bridgeInstanceId = (req: any) => req.bridgeInstanceId as string;
const SESSION = 30 * 86400;

// ---- Herkese açık: web arayüzü, giriş ----
const webDir = path.resolve(config.webDir);
const serve = (name: string, type: string) => async (_q: any, reply: any) => {
  const f = path.join(webDir, name);
  return fs.existsSync(f) ? reply.type(type).send(fs.readFileSync(f)) : reply.code(404).send('web/ klasörü bulunamadı');
};
app.get('/', serve('index.html', 'text/html; charset=utf-8'));
app.get('/app.js', serve('app.js', 'text/javascript; charset=utf-8'));
app.get('/collaboration', serve('collaboration.html', 'text/html; charset=utf-8'));
app.get('/collaboration.js', serve('collaboration.js', 'text/javascript; charset=utf-8'));
app.get('/collaboration.css', serve('collaboration.css', 'text/css; charset=utf-8'));
app.get('/health', async () => ({ ok: true, bridgePending: pendingBridge() }));
app.get('/config', async () => ({ googleClientId: config.googleClientId, devLogin: config.allowDevLogin }));

app.post('/auth/google', {
  preHandler: rateLimit('auth-google', 10, 10 * 60 * 1000, 'Çok fazla Google giriş denemesi. Birkaç dakika sonra tekrar dene.'),
}, async (req, reply) => {
  const body = req.body as { idToken?: unknown } | null;
  if (!body || typeof body.idToken !== 'string' || body.idToken.length > 10000) {
    return reply.code(400).send({ error: 'INVALID_GOOGLE_TOKEN', message: 'Google giriş bilgisi eksik veya geçersiz.' });
  }
  const g = await verifyGoogle(body.idToken);
  if (!g) return reply.code(401).send({ error: 'GOOGLE_AUTH_FAILED', message: 'Google girişi doğrulanamadı. Tekrar giriş yap.' });
  if (config.allowedEmails.length && !config.allowedEmails.includes(g.email.toLowerCase()))
    return reply.code(403).send({ error: 'Bu e-posta Dev Platform için yetkilendirilmemiş.' });
  const u = upsertUser(g.email.toLowerCase(), g.name);
  return { token: signToken(u.id, 'session', SESSION), user: u };
});
app.post('/auth/dev', {
  preHandler: rateLimit('auth-dev', 5, 15 * 60 * 1000, 'Çok fazla geliştirici giriş denemesi. Daha sonra tekrar dene.'),
}, async (req, reply) => {
  if (!config.allowDevLogin) return reply.code(403).send({ error: 'Geliştirici girişi kapalı (ALLOW_DEV_LOGIN=1)' });
  const b = req.body as { email?: unknown; name?: unknown } | null;
  if (!b || typeof b.email !== 'string') return reply.code(400).send({ error: 'INVALID_EMAIL', message: 'Geçerli bir e-posta adresi gerekli.' });
  const email = b.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
    return reply.code(400).send({ error: 'INVALID_EMAIL', message: 'Geçerli bir e-posta adresi gerekli.' });
  }
  if (config.allowedEmails.length && !config.allowedEmails.includes(email))
    return reply.code(403).send({ error: 'Bu e-posta Dev Platform için yetkilendirilmemiş.' });
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : email;
  const u = upsertUser(email, name);
  return { token: signToken(u.id, 'session', SESSION), user: u };
});


const PUBLIC = new Set(['/', '/app.js', '/collaboration', '/collaboration.js', '/collaboration.css', '/health', '/config', '/auth/google', '/auth/dev', '/auth/github/callback']);
app.addHook('preHandler', async (req, reply) => {
  const url = req.url.split('?')[0];
  if (req.method === 'OPTIONS' || PUBLIC.has(url) || url.startsWith('/share/')) return;
  const v = verifyToken((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  if (!v || !getUser(v.uid)) return reply.code(401).send({ error: 'Giriş gerekli' });
  if (v.kind === 'extension' && !url.startsWith('/bridge/')) return reply.code(403).send({ error: "Eklenti token'ı sadece /bridge için geçerli" });
  if (url.startsWith('/ai-accounts') && v.kind !== 'session') {
    return reply.code(403).send({ error: 'AI API hesaplarını yalnızca web oturumundan yönetebilirsin.' });
  }
  if (v.kind === 'integration' && (url.startsWith('/auth/') || url.startsWith('/bridge/')))
    return reply.code(403).send({ error: 'Entegrasyon anahtarı bu kimlik doğrulama veya Chrome köprü rotasına erişemez.' });
  (req as any).uid = v.uid;
  (req as any).bridgeInstanceId = v.instanceId ?? 'legacy';
  (req as any).bridgeInstanceLabel = v.instanceLabel ?? 'Eski Chrome bağlantısı';
  const p = req.params as any;
  if (p?.owner && (!safe.test(p.owner) || !safe.test(p.repo))) return reply.code(400).send({ error: 'Geçersiz depo adı' });
});

app.post('/auth/github/start', {
  preHandler: rateLimit('auth-github-start', 10, 15 * 60 * 1000, 'Çok fazla GitHub bağlantı denemesi. Daha sonra tekrar dene.'),
}, async (req, reply) => {
  if (!config.githubOAuthClientId || !config.githubOAuthClientSecret)
    return reply.code(503).send({ error: 'Sunucuda GITHUB_OAUTH_CLIENT_ID ve GITHUB_OAUTH_CLIENT_SECRET ayarlanmalı.' });
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', config.githubOAuthClientId);
  url.searchParams.set('redirect_uri', config.githubOAuthCallbackUrl);
  url.searchParams.set('scope', config.githubOAuthScope);
  url.searchParams.set('state', signOAuthState(uid(req)));
  return { url: url.toString() };
});
app.get('/auth/github/callback', async (req, reply) => {
  const q = req.query as { code?: string; state?: string; error?: string };
  const userId = verifyOAuthState(q.state ?? '');
  if (!userId || !getUser(userId) || !q.code || q.error) return reply.redirect('/?github=error');
  try {
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: config.githubOAuthClientId, client_secret: config.githubOAuthClientSecret, code: q.code, redirect_uri: config.githubOAuthCallbackUrl }),
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    const result = await response.json() as { access_token?: string; error?: string };
    if (!response.ok || !result.access_token) throw new Error(result.error ?? 'GitHub token alınamadı');
    const profileResponse = await fetch('https://api.github.com/user', {
      headers: { authorization: 'Bearer ' + result.access_token, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    if (!profileResponse.ok) throw new Error('GitHub profili doğrulanamadı');
    saveGithubToken(userId, result.access_token);
    return reply.redirect('/?github=connected');
  } catch (error) {
    req.log.error(error);
    return reply.redirect('/?github=error');
  }
});
app.get('/auth/github/status', async (req) => {
  try {
    const profile = await githubProfile(uid(req));
    return profile ? { connected: true, login: profile.login, htmlUrl: profile.html_url } : { connected: false };
  } catch { removeGithubToken(uid(req)); return { connected: false, error: 'GitHub token geçersiz; yeniden bağlanın.' }; }
});
app.delete('/auth/github', async (req) => {
  removeGithubToken(uid(req));
  return { connected: false };
});

app.get('/me', async (req) => getUser(uid(req)));
app.post('/auth/extension-token', {
  preHandler: rateLimit('issue-extension-token', 10, 60 * 60 * 1000, 'Saatlik Chrome anahtarı oluşturma sınırına ulaşıldı.'),
}, async (req, reply) => {
  const body = req.body as { label?: unknown } | null;
  const label = typeof body?.label === 'string' ? body.label.trim() : 'Chrome bağlantısı';
  if (!label || label.length > 80) {
    return reply.code(400).send({ error: 'INVALID_EXTENSION_LABEL', message: 'Chrome hesap adı 1-80 karakter olmalı.' });
  }
  const instanceId = randomUUID();
  return {
    token: signToken(uid(req), 'extension', 365 * 86400, { instanceId, label }),
    instanceId,
    label,
  };
});
app.post('/auth/integration-token', {
  preHandler: rateLimit('issue-integration-token', 10, 60 * 60 * 1000, 'Saatlik entegrasyon anahtarı oluşturma sınırına ulaşıldı.'),
}, async (req) => ({ token: signToken(uid(req), 'integration', 90 * 86400) }));
app.get('/providers', async (req) => listProviders(uid(req)));
app.get('/provider-plugins', async () => ({
  maxAgentsPerTask: 16,
  accountProviders: AI_PROVIDERS,
  plugins: [
    { id: 'gemini', label: 'Google Gemini', protocol: 'google-generative-language' },
    ...listProviderPlugins(),
  ],
}));

app.get('/ai-accounts', async (req) => listAiAccounts(uid(req)));
app.post('/ai-accounts', {
  preHandler: rateLimit('create-ai-account', 10, 10 * 60 * 1000, 'Çok fazla AI hesabı ekleme isteği. Daha sonra tekrar dene.'),
}, async (req, reply) => {
  const body = req.body as { provider?: unknown; label?: unknown; apiKey?: unknown; model?: unknown } | null;
  if (!body || !isAiProvider(body.provider) ||
      typeof body.label !== 'string' || typeof body.apiKey !== 'string' ||
      (body.model !== undefined && typeof body.model !== 'string')) {
    return reply.code(400).send({
      error: 'INVALID_AI_ACCOUNT',
      message: 'Sağlayıcı, hesap adı ve API anahtarı gerekli. Desteklenenler: Gemini, Groq, OpenRouter, Mistral.',
    });
  }
  try {
    const account = createAiAccount(uid(req), body.provider, body.label, body.apiKey, body.model as string | undefined);
    return reply.code(201).send(account);
  } catch (error) {
    return reply.code(400).send({ error: 'INVALID_AI_ACCOUNT', message: (error as Error).message });
  }
});
app.delete('/ai-accounts/:id', async (req, reply) => {
  const id = (req.params as any).id;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) {
    return reply.code(400).send({ error: 'INVALID_AI_ACCOUNT_ID' });
  }
  return deleteAiAccount(uid(req), id)
    ? { deleted: true }
    : reply.code(404).send({ error: 'AI hesabı bulunamadı.' });
});

// ---- Sohbetler (cihazlar arası, kapatınca silinmez) ----
app.post('/chats', async (req, reply) => {
  const b = (req.body ?? {}) as { title?: string; repo?: string };
  if (b.repo && !repoRe.test(b.repo)) return reply.code(400).send({ error: 'repo biçimi: sahip/depo' });
  return createChat(uid(req), b.title, b.repo);
});
app.get('/chats', async (req) => listChats(uid(req)).map(c => ({ id: c.id, title: c.title, repo: c.repo, updatedAt: c.updatedAt })));
app.get('/chats/:id', async (req, reply) => {
  const c = getChat((req.params as any).id);
  return c && c.userId === uid(req) ? c : reply.code(404).send({ error: 'Sohbet yok' });
});
app.get('/chats/:id/tasks', async (req, reply) => {
  const c = getChat((req.params as any).id);
  return c && c.userId === uid(req) ? tasksOfChat(c.id) : reply.code(404).send({ error: 'Sohbet yok' });
});
app.delete('/chats/:id', async (req, reply) => {
  const c = getChat((req.params as any).id);
  if (!c || c.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet yok' });
  deleteChat(c.id); return { deleted: true };
});

function sharedTaskView(t: any) {
  return {
    id: t.id, chatId: t.chatId, mode: t.mode, prompt: t.prompt,
    providers: t.providers, status: t.status, result: t.result,
    error: t.error, events: t.events ?? [], createdAt: t.createdAt,
    updatedAt: t.updatedAt, commit: t.commit, readOnly: t.readOnly,
  };
}
async function assertSharedProjectAccess(chat: Chat, edit: boolean, autoCommit: boolean) {
  if (!chat.repo) return;
  const [owner, repo] = chat.repo.split('/');
  const access = await getAccess(owner, repo, chat.userId);
  if ((edit || autoCommit) && !access.canWrite) {
    throw new Error('Proje sahibi bu GitHub deposuna yazma izni vermemiş. Dosya düzenleme/commit isteği reddedildi.');
  }
}
function launchSharedTask(chat: Chat, input: {
  prompt: string; providers: string[]; mode: Mode; manager?: string;
  subtasks?: { provider: string; prompt: string }[];
  edit: boolean; autoCommit: boolean; requesterName: string; shareId: string; capability: string;
}) {
  const task = createTask({
    chatId: chat.id, userId: chat.userId, mode: input.mode,
    shareId: input.shareId, requesterName: input.requesterName,
    approvedCapabilities: [input.capability],
    prompt: input.prompt, repo: chat.repo, providers: input.providers,
    manager: input.manager,
    historyLen: chat.messages.length, edit: input.edit || input.autoCommit,
    autoCommit: input.autoCommit, peerQuestions: true, generalQuestions: false,
    subtasks: (input.subtasks ?? []).map((sub, index) => ({
      id: 's' + index, provider: sub.provider, prompt: sub.prompt, status: 'queued' as const,
    })),
  });
  addMessage(chat, {
    role: 'user',
    content: '[Paylaşılan proje isteği · ' + input.requesterName + '] ' + input.prompt,
  });
  addRoomMessage({
    chatId: chat.id, senderId: 'system', senderName: 'Dev Platform',
    senderRole: 'system',
    content: input.requesterName + ' için AI görevi başlatıldı · ' + task.id.slice(0, 8),
  });
  flushStore();
  enqueue(task.id);
  return task;
}

// Proje sahibinin davet bağlantıları ve canlı sohbeti.
app.get('/chats/:id/collaboration', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  return {
    chat: { id: chat.id, title: chat.title, repo: chat.repo },
    messages: listRoomMessages(chat.id),
    shares: listChatShares(chat.id, uid(req)),
    permissionRequests: listAiPermissionRequests(chat.id),
    tasks: tasksOfChat(chat.id).map(sharedTaskView),
  };
});
app.post('/chats/:id/room/messages', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  const body = req.body as { content?: unknown } | null;
  if (!body || typeof body.content !== 'string' || !body.content.trim() || body.content.length > 12000)
    return reply.code(400).send({ error: 'Mesaj boş olamaz ve 12.000 karakteri aşamaz.' });
  return addRoomMessage({
    chatId: chat.id, senderId: uid(req), senderName: getUser(uid(req))?.name ?? 'Proje sahibi',
    senderRole: 'owner', content: body.content.trim(),
  });
});
app.post('/chats/:id/shares', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  const body = req.body as { label?: unknown; permissions?: unknown; expiresInHours?: unknown } | null;
  const allowed = ['view', 'chat', 'ai'];
  if (body?.permissions !== undefined &&
      (!Array.isArray(body.permissions) || body.permissions.length > 3 ||
       body.permissions.some(p => typeof p !== 'string' || !allowed.includes(p))))
    return reply.code(400).send({ error: 'Paylaşım izinleri geçersiz.' });
  if (body?.label !== undefined && (typeof body.label !== 'string' || body.label.length > 80))
    return reply.code(400).send({ error: 'Bağlantı adı en fazla 80 karakter olabilir.' });
  if (body?.expiresInHours !== undefined &&
      (!Number.isSafeInteger(body.expiresInHours) || (body.expiresInHours as number) < 1 || (body.expiresInHours as number) > 720))
    return reply.code(400).send({ error: 'Bağlantı süresi 1-720 saat arasında olmalı.' });
  try {
    const created = createChatShare({
      chatId: chat.id, ownerId: uid(req),
      label: body?.label as string | undefined,
      permissions: body?.permissions as any,
      expiresInHours: body?.expiresInHours as number | undefined,
    });
    return reply.code(201).send({
      ...created.share,
      url: '/collaboration?share=' + encodeURIComponent(created.token),
    });
  } catch (error) {
    return reply.code(400).send({ error: (error as Error).message });
  }
});
app.delete('/chats/:id/shares/:shareId', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  const { shareId } = req.params as any;
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  return revokeChatShare(chat.id, uid(req), shareId)
    ? { revoked: true }
    : reply.code(404).send({ error: 'Aktif davet bağlantısı bulunamadı.' });
});
app.post('/chats/:id/permissions/:requestId/decision', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  const { requestId } = req.params as any;
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  const body = req.body as { choiceId?: unknown } | null;
  if (!body || typeof body.choiceId !== 'string') return reply.code(400).send({ error: 'İzin seçeneği gerekli.' });
  const pending = getAiPermissionRequest(requestId);
  if (!pending || pending.chatId !== chat.id || pending.ownerId !== uid(req) || pending.status !== 'pending')
    return reply.code(404).send({ error: 'Bekleyen izin isteği bulunamadı.' });
  const choice = pending.choices.find(item => item.id === body.choiceId);
  if (!choice) return reply.code(400).send({ error: 'Seçilen izin seçeneği bu isteğe ait değil.' });
  if (choice.effect !== 'deny') {
    try { await assertSharedProjectAccess(chat, pending.edit, pending.autoCommit); }
    catch (error) { return reply.code(403).send({ error: (error as Error).message }); }
  }
  const decision = decideAiPermissionRequest(requestId, chat.id, uid(req), body.choiceId);
  if (!decision) return reply.code(409).send({ error: 'İzin isteği başka bir işlem tarafından yanıtlandı.' });
  if (decision.effect === 'deny') {
    addRoomMessage({
      chatId: chat.id, senderId: 'system', senderName: 'Dev Platform',
      senderRole: 'system', content: pending.requesterName + ' tarafından istenen AI görevi reddedildi.',
    });
    return { status: 'denied' };
  }
  try {
    const selectedChoice = pending.choices.find(item => item.id === body.choiceId)!;
    const task = launchSharedTask(chat, {
      ...pending,
      prompt: pending.prompt + '\\n\\nProje sahibinin izin seçimi: ' + selectedChoice.label +
        '. Bu seçimin kapsamına sadık kal; daha geniş yetki varsayma.',
    });
    attachPermissionTask(pending.id, task.id);
    addRoomMessage({
      chatId: chat.id, senderId: 'system', senderName: 'Dev Platform',
      senderRole: 'system',
      content: 'İzin kararı: ' + selectedChoice.label,
    });
    return { status: 'approved', effect: decision.effect, task: sharedTaskView(task) };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: 'İzin verildi ancak görev başlatılamadı. Proje sahibinin sunucu kayıtlarını kontrol etmesi gerekiyor.' });
  }
});

// Özel davet bağlantısı: sadece bağlantıdaki sohbet izinleri kadar erişim verir.
app.get('/share/:token', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  const chat = share ? getChat(share.chatId) : undefined;
  if (!share || !chat) return reply.code(404).send({ error: 'Davet bağlantısı geçersiz, iptal edilmiş veya süresi dolmuş.' });
  return {
    chat: { id: chat.id, title: chat.title, repo: chat.repo },
    share: { id: share.id, label: share.label, permissions: share.permissions, expiresAt: share.expiresAt },
    messages: listRoomMessages(chat.id),
    providers: share.permissions.includes('ai')
      ? listProviders(chat.userId, share.id).filter(p => p.available).map(p => ({ id: p.id, label: p.label, kind: p.kind }))
      : [],
    permissionRequests: share.permissions.includes('ai') ? listSharePermissionRequests(chat.id, share.id) : [],
  };
});
app.post('/share/:token/join', async (req, reply) => {
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const session = verifyToken(token);
  if (!session || session.kind !== 'session' || !getUser(session.uid)) {
    return reply.code(401).send({ error: 'Kendi Dev Platform hesabınla giriş yapmalısın. Bu adım AI eklentini ve hesabını projeye güvenli bağlar.' });
  }
  const body = req.body as { name?: unknown } | null;
  const name = typeof body?.name === 'string' && body.name.trim()
    ? body.name.trim().slice(0, 80)
    : getUser(session.uid)?.name ?? 'Katılımcı';
  try {
    const member = joinChatShare((req.params as any).token, session.uid, name);
    if (!member) return reply.code(403).send({ error: 'Bu bağlantı AI katılımına izin vermiyor veya hesap sahibi davet sahibi.' });
    const share = resolveChatShare((req.params as any).token)!;
    const chat = getChat(share.chatId);
    return {
      joined: true,
      member,
      members: listShareMembers(share.id),
      providers: chat ? listProviders(chat.userId, share.id).filter(p => p.available) : [],
    };
  } catch (error) {
    return reply.code(400).send({ error: (error as Error).message });
  }
});
app.get('/share/:token/messages', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('view')) return reply.code(404).send({ error: 'Davet bağlantısı geçersiz veya erişim izni yok.' });
  const after = Number((req.query as any).after ?? 0);
  if (!Number.isSafeInteger(after) || after < 0) return reply.code(400).send({ error: 'Mesaj imleci geçersiz.' });
  return { messages: listRoomMessages(share.chatId, after) };
});
app.post('/share/:token/messages', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('chat')) return reply.code(403).send({ error: 'Bu davet bağlantısı sohbet yazma izni içermiyor.' });
  const body = req.body as { name?: unknown; content?: unknown } | null;
  if (!body || typeof body.content !== 'string' || !body.content.trim() || body.content.length > 12000 ||
      (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 80)))
    return reply.code(400).send({ error: 'Geçerli bir ad ve 12.000 karakterden kısa mesaj gerekli.' });
  const message = addRoomMessage({
    chatId: share.chatId, senderId: 'share:' + share.id,
    senderName: typeof body.name === 'string' ? body.name.trim() : 'Davetli',
    senderRole: 'guest', content: body.content.trim(),
  });
  return reply.code(201).send(message);
});
app.get('/share/:token/tasks', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('ai')) return reply.code(403).send({ error: 'Bu davet bağlantısı AI erişimi içermiyor.' });
  const tasks = tasksOfChat(share.chatId).filter(t => t.shareId === share.id).map(sharedTaskView);
  return { tasks, permissionRequests: listSharePermissionRequests(share.chatId, share.id) };
});
function parseOwnerPermissionPrompt(value: string) {
  const match = value.match(/\[\[ASK_OWNER\]\]([\s\S]*?)\[\[\/ASK_OWNER\]\]/);
  if (!match) return { prompt: value.trim(), question: value.trim(), choices: undefined as any };
  let payload: any;
  try { payload = JSON.parse(match[1].trim()); }
  catch { throw new Error('ASK_OWNER bloğundaki JSON okunamadı.'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      typeof payload.question !== 'string' || !payload.question.trim() || payload.question.length > 4000 ||
      !Array.isArray(payload.choices) || payload.choices.length < 1 || payload.choices.length > 12) {
    throw new Error('ASK_OWNER için soru ve 1-12 seçenek gerekli.');
  }
  const choices = payload.choices.map((choice: any, index: number) => ({
    id: typeof choice?.id === 'string' && /^[a-z0-9_-]{1,32}$/.test(choice.id)
      ? choice.id : 'choice-' + (index + 1),
    label: typeof choice?.label === 'string' ? choice.label : '',
    effect: choice?.effect,
  }));
  if (choices.some((choice: any) => !choice.label.trim() || choice.label.length > 240 ||
      !['once', 'always', 'deny'].includes(choice.effect)) ||
      new Set(choices.map((choice: any) => choice.id)).size !== choices.length) {
    throw new Error('ASK_OWNER seçeneklerinde benzersiz kimlik, görünen metin ve once/always/deny etkisi gerekli.');
  }
  const surroundingPrompt = (value.slice(0, match.index) + value.slice((match.index ?? 0) + match[0].length)).trim();
  const taskPrompt = surroundingPrompt || (typeof payload.task === 'string' ? payload.task.trim() : '') ||
    'Proje sahibinin seçtiği izin seçeneğine göre şu işlemi gerçekleştir: ' + payload.question.trim();
  return { prompt: taskPrompt, question: payload.question.trim(), choices };
}

app.post('/share/:token/tasks', {
  preHandler: rateLimit('shared-ai-request', 10, 10 * 60 * 1000, 'Çok fazla AI isteği. Biraz sonra tekrar dene.'),
}, async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('ai')) return reply.code(403).send({ error: 'Bu davet bağlantısı AI isteği gönderme izni içermiyor.' });
  const chat = getChat(share.chatId);
  if (!chat) return reply.code(404).send({ error: 'Proje sohbeti bulunamadı.' });
  const body = req.body as {
    name?: unknown; prompt?: unknown; providers?: unknown; mode?: unknown;
    manager?: unknown; edit?: unknown; autoCommit?: unknown; subtasks?: unknown;
  } | null;
  const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  let permissionData: ReturnType<typeof parseOwnerPermissionPrompt>;
  try { permissionData = parseOwnerPermissionPrompt(rawPrompt); }
  catch (error) { return reply.code(400).send({ error: (error as Error).message }); }
  const prompt = permissionData.prompt;
  const selected = body?.providers;
  const mode = body?.mode ?? 'team';
  const edit = body?.edit === true;
  const autoCommit = body?.autoCommit === true;
  const manager = typeof body?.manager === 'string' ? body.manager : undefined;
  const requesterName = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Davetli';
  const modes: Mode[] = ['single', 'team', 'split', 'manager'];
  if (!prompt || prompt.length > 30000 || !Array.isArray(selected) || !selected.length || selected.length > 16 ||
      selected.some(p => typeof p !== 'string' || !/^[a-z][a-z0-9:_-]{0,79}$/i.test(p)) ||
      typeof mode !== 'string' || !modes.includes(mode as Mode) || (autoCommit && !edit))
    return reply.code(400).send({ error: 'Geçerli görev metni, AI hesapları ve çalışma modu gerekli.' });
  if (new Set(selected).size !== selected.length) return reply.code(400).send({ error: 'Aynı AI bağlantısı birden fazla seçilemez.' });
  const allProviders = selected as string[];
  let providers = allProviders;
  let subtasks: { provider: string; prompt: string }[] | undefined;
  if (mode === 'single' && allProviders.length !== 1)
    return reply.code(400).send({ error: 'Tekli modda bir AI seçilmeli.' });
  if (mode === 'split') {
    if (body?.subtasks !== undefined) {
      if (!Array.isArray(body.subtasks) || body.subtasks.length !== allProviders.length ||
          body.subtasks.some(item => !item || typeof item !== 'object' || Array.isArray(item) ||
            typeof (item as any).provider !== 'string' || !allProviders.includes((item as any).provider) ||
            typeof (item as any).prompt !== 'string' || !(item as any).prompt.trim() ||
            (item as any).prompt.length > 30000)) {
        return reply.code(400).send({ error: 'Split modunda her seçili AI için ayrı ve geçerli bir görev gerekli.' });
      }
      subtasks = body.subtasks as { provider:string; prompt:string }[];
      if (new Set(subtasks.map(item => item.provider)).size !== allProviders.length) {
        return reply.code(400).send({ error: 'Split görevlerinde her AI tam bir kez bulunmalı.' });
      }
    } else {
      subtasks = allProviders.map(provider => ({ provider, prompt }));
    }
  }
  if (mode === 'manager') {
    if (!manager || !allProviders.includes(manager) || allProviders.length < 2)
      return reply.code(400).send({ error: 'Yönetici modunda yönetici AI ve en az bir çalışan AI seçilmeli.' });
    providers = allProviders.filter(id => id !== manager);
  }
  const available = listProviders(chat.userId, share.id);
  const unavailable = allProviders.filter(id => !available.some(p => p.id === id && p.available));
  if (unavailable.length) return reply.code(409).send({ error: 'Proje sahibinin seçilen AI bağlantılarından bazıları hazır değil.', unavailable });
  const capability = autoCommit ? 'github.commit' : edit ? 'project.edit' : 'ai.run';
  const requestInput = {
    chatId: chat.id, ownerId: chat.userId, shareId: share.id,
    requesterId: 'share:' + share.id, requesterName, prompt,
    question: permissionData.question, choices: permissionData.choices, providers,
    mode: mode as Mode, manager, subtasks, capability, edit, autoCommit,
  };
  try {
    await assertSharedProjectAccess(chat, edit, autoCommit);
    if (capability === 'ai.run' || hasPermanentAiGrant(share.id, capability)) {
      const task = launchSharedTask(chat, requestInput);
      if (capability !== 'ai.run') {
        addRoomMessage({
          chatId: chat.id, senderId: 'system', senderName: 'Dev Platform',
          senderRole: 'system', content: 'Bu işlem için daha önce verilen kalıcı izin kullanıldı.',
        });
      }
      return reply.code(202).send({
        status: 'started',
        effect: capability === 'ai.run' ? 'share-permission' : 'always',
        task: sharedTaskView(task),
      });
    }
    const request = createAiPermissionRequest(requestInput);
    addRoomMessage({
      chatId: chat.id, senderId: 'share:' + share.id, senderName: requesterName,
      senderRole: 'guest', content: 'İzin sorusu: ' + permissionData.question,
    });
    return reply.code(202).send({ status: 'approval_required', request });
  } catch (error) {
    return reply.code(403).send({ error: (error as Error).message });
  }
});ort fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { signOAuthState, signToken, verifyGoogle, verifyOAuthState, verifyToken } from './auth.js';
import { BRIDGE_SITES, closeBridge, isBridgeSite, pendingBridge, pullBridge, pushBridge, touchBridge } from './bridge.js';
import { rateLimit } from './rate-limit.js';
import { config } from './config.js';
import { commitFiles, fileUrl, getAccess, getFile, getTree, githubProfile } from './github.js';
import { firstApiProvider, listProviders } from './providers.js';
import { AI_PROVIDERS, createAiAccount, deleteAiAccount, isAiProvider, listAiAccounts } from './ai-credentials.js';
import { listProviderPlugins } from './provider-plugins.js';
import { enqueue, resumeUnfinished } from './queue.js';
import { addMessage, createChat, createTask, deleteChat, findTaskByClientRequest, flushStore, getChat, getTask, getUser, listChats, tasksOfChat, upsertUser } from './store.js';
import type { Chat, Mode } from './types.js';
import { removeGithubToken, saveGithubToken } from './credentials.js';
import {
  addRoomMessage, attachPermissionTask, createAiPermissionRequest, createChatShare,
  decideAiPermissionRequest, getAiPermissionRequest, hasPermanentAiGrant,
  listAiPermissionRequests, listChatShares, listRoomMessages, listSharePermissionRequests,
  resolveChatShare, revokeChatShare,
} from './collaboration.js';

const app = Fastify({ logger: true, bodyLimit: 2 * 1024 * 1024 });
await app.register(cors, {
  origin(origin, callback) {
    const isConfiguredWebOrigin = !!origin && config.webOrigins.includes(origin);
    const isChromeExtension = !!origin && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    callback(null, !origin || isConfiguredWebOrigin || isChromeExtension);
  },
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['authorization', 'content-type'],
});

const safe = /^[\w.-]+$/;
const repoRe = /^[\w.-]+\/[\w.-]+$/;
const uid = (req: any) => req.uid as string;
const bridgeInstanceId = (req: any) => req.bridgeInstanceId as string;
const SESSION = 30 * 86400;

// ---- Herkese açık: web arayüzü, giriş ----
const webDir = path.resolve(config.webDir);
const serve = (name: string, type: string) => async (_q: any, reply: any) => {
  const f = path.join(webDir, name);
  return fs.existsSync(f) ? reply.type(type).send(fs.readFileSync(f)) : reply.code(404).send('web/ klasörü bulunamadı');
};
app.get('/', serve('index.html', 'text/html; charset=utf-8'));
app.get('/app.js', serve('app.js', 'text/javascript; charset=utf-8'));
app.get('/collaboration', serve('collaboration.html', 'text/html; charset=utf-8'));
app.get('/collaboration.js', serve('collaboration.js', 'text/javascript; charset=utf-8'));
app.get('/collaboration.css', serve('collaboration.css', 'text/css; charset=utf-8'));
app.get('/health', async () => ({ ok: true, bridgePending: pendingBridge() }));
app.get('/config', async () => ({ googleClientId: config.googleClientId, devLogin: config.allowDevLogin }));

app.post('/auth/google', {
  preHandler: rateLimit('auth-google', 10, 10 * 60 * 1000, 'Çok fazla Google giriş denemesi. Birkaç dakika sonra tekrar dene.'),
}, async (req, reply) => {
  const body = req.body as { idToken?: unknown } | null;
  if (!body || typeof body.idToken !== 'string' || body.idToken.length > 10000) {
    return reply.code(400).send({ error: 'INVALID_GOOGLE_TOKEN', message: 'Google giriş bilgisi eksik veya geçersiz.' });
  }
  const g = await verifyGoogle(body.idToken);
  if (!g) return reply.code(401).send({ error: 'GOOGLE_AUTH_FAILED', message: 'Google girişi doğrulanamadı. Tekrar giriş yap.' });
  if (config.allowedEmails.length && !config.allowedEmails.includes(g.email.toLowerCase()))
    return reply.code(403).send({ error: 'Bu e-posta Dev Platform için yetkilendirilmemiş.' });
  const u = upsertUser(g.email.toLowerCase(), g.name);
  return { token: signToken(u.id, 'session', SESSION), user: u };
});
app.post('/auth/dev', {
  preHandler: rateLimit('auth-dev', 5, 15 * 60 * 1000, 'Çok fazla geliştirici giriş denemesi. Daha sonra tekrar dene.'),
}, async (req, reply) => {
  if (!config.allowDevLogin) return reply.code(403).send({ error: 'Geliştirici girişi kapalı (ALLOW_DEV_LOGIN=1)' });
  const b = req.body as { email?: unknown; name?: unknown } | null;
  if (!b || typeof b.email !== 'string') return reply.code(400).send({ error: 'INVALID_EMAIL', message: 'Geçerli bir e-posta adresi gerekli.' });
  const email = b.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
    return reply.code(400).send({ error: 'INVALID_EMAIL', message: 'Geçerli bir e-posta adresi gerekli.' });
  }
  if (config.allowedEmails.length && !config.allowedEmails.includes(email))
    return reply.code(403).send({ error: 'Bu e-posta Dev Platform için yetkilendirilmemiş.' });
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : email;
  const u = upsertUser(email, name);
  return { token: signToken(u.id, 'session', SESSION), user: u };
});


const PUBLIC = new Set(['/', '/app.js', '/collaboration', '/collaboration.js', '/collaboration.css', '/health', '/config', '/auth/google', '/auth/dev', '/auth/github/callback']);
app.addHook('preHandler', async (req, reply) => {
  const url = req.url.split('?')[0];
  if (req.method === 'OPTIONS' || PUBLIC.has(url) || url.startsWith('/share/')) return;
  const v = verifyToken((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  if (!v || !getUser(v.uid)) return reply.code(401).send({ error: 'Giriş gerekli' });
  if (v.kind === 'extension' && !url.startsWith('/bridge/')) return reply.code(403).send({ error: "Eklenti token'ı sadece /bridge için geçerli" });
  if (url.startsWith('/ai-accounts') && v.kind !== 'session') {
    return reply.code(403).send({ error: 'AI API hesaplarını yalnızca web oturumundan yönetebilirsin.' });
  }
  if (v.kind === 'integration' && (url.startsWith('/auth/') || url.startsWith('/bridge/')))
    return reply.code(403).send({ error: 'Entegrasyon anahtarı bu kimlik doğrulama veya Chrome köprü rotasına erişemez.' });
  (req as any).uid = v.uid;
  (req as any).bridgeInstanceId = v.instanceId ?? 'legacy';
  (req as any).bridgeInstanceLabel = v.instanceLabel ?? 'Eski Chrome bağlantısı';
  const p = req.params as any;
  if (p?.owner && (!safe.test(p.owner) || !safe.test(p.repo))) return reply.code(400).send({ error: 'Geçersiz depo adı' });
});

app.post('/auth/github/start', {
  preHandler: rateLimit('auth-github-start', 10, 15 * 60 * 1000, 'Çok fazla GitHub bağlantı denemesi. Daha sonra tekrar dene.'),
}, async (req, reply) => {
  if (!config.githubOAuthClientId || !config.githubOAuthClientSecret)
    return reply.code(503).send({ error: 'Sunucuda GITHUB_OAUTH_CLIENT_ID ve GITHUB_OAUTH_CLIENT_SECRET ayarlanmalı.' });
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', config.githubOAuthClientId);
  url.searchParams.set('redirect_uri', config.githubOAuthCallbackUrl);
  url.searchParams.set('scope', config.githubOAuthScope);
  url.searchParams.set('state', signOAuthState(uid(req)));
  return { url: url.toString() };
});
app.get('/auth/github/callback', async (req, reply) => {
  const q = req.query as { code?: string; state?: string; error?: string };
  const userId = verifyOAuthState(q.state ?? '');
  if (!userId || !getUser(userId) || !q.code || q.error) return reply.redirect('/?github=error');
  try {
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: config.githubOAuthClientId, client_secret: config.githubOAuthClientSecret, code: q.code, redirect_uri: config.githubOAuthCallbackUrl }),
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    const result = await response.json() as { access_token?: string; error?: string };
    if (!response.ok || !result.access_token) throw new Error(result.error ?? 'GitHub token alınamadı');
    const profileResponse = await fetch('https://api.github.com/user', {
      headers: { authorization: 'Bearer ' + result.access_token, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    if (!profileResponse.ok) throw new Error('GitHub profili doğrulanamadı');
    saveGithubToken(userId, result.access_token);
    return reply.redirect('/?github=connected');
  } catch (error) {
    req.log.error(error);
    return reply.redirect('/?github=error');
  }
});
app.get('/auth/github/status', async (req) => {
  try {
    const profile = await githubProfile(uid(req));
    return profile ? { connected: true, login: profile.login, htmlUrl: profile.html_url } : { connected: false };
  } catch { removeGithubToken(uid(req)); return { connected: false, error: 'GitHub token geçersiz; yeniden bağlanın.' }; }
});
app.delete('/auth/github', async (req) => {
  removeGithubToken(uid(req));
  return { connected: false };
});

app.get('/me', async (req) => getUser(uid(req)));
app.post('/auth/extension-token', {
  preHandler: rateLimit('issue-extension-token', 10, 60 * 60 * 1000, 'Saatlik Chrome anahtarı oluşturma sınırına ulaşıldı.'),
}, async (req, reply) => {
  const body = req.body as { label?: unknown } | null;
  const label = typeof body?.label === 'string' ? body.label.trim() : 'Chrome bağlantısı';
  if (!label || label.length > 80) {
    return reply.code(400).send({ error: 'INVALID_EXTENSION_LABEL', message: 'Chrome hesap adı 1-80 karakter olmalı.' });
  }
  const instanceId = randomUUID();
  return {
    token: signToken(uid(req), 'extension', 365 * 86400, { instanceId, label }),
    instanceId,
    label,
  };
});
app.post('/auth/integration-token', {
  preHandler: rateLimit('issue-integration-token', 10, 60 * 60 * 1000, 'Saatlik entegrasyon anahtarı oluşturma sınırına ulaşıldı.'),
}, async (req) => ({ token: signToken(uid(req), 'integration', 90 * 86400) }));
app.get('/providers', async (req) => listProviders(uid(req)));
app.get('/provider-plugins', async () => ({
  maxAgentsPerTask: 16,
  accountProviders: AI_PROVIDERS,
  plugins: [
    { id: 'gemini', label: 'Google Gemini', protocol: 'google-generative-language' },
    ...listProviderPlugins(),
  ],
}));

app.get('/ai-accounts', async (req) => listAiAccounts(uid(req)));
app.post('/ai-accounts', {
  preHandler: rateLimit('create-ai-account', 10, 10 * 60 * 1000, 'Çok fazla AI hesabı ekleme isteği. Daha sonra tekrar dene.'),
}, async (req, reply) => {
  const body = req.body as { provider?: unknown; label?: unknown; apiKey?: unknown; model?: unknown } | null;
  if (!body || !isAiProvider(body.provider) ||
      typeof body.label !== 'string' || typeof body.apiKey !== 'string' ||
      (body.model !== undefined && typeof body.model !== 'string')) {
    return reply.code(400).send({
      error: 'INVALID_AI_ACCOUNT',
      message: 'Sağlayıcı, hesap adı ve API anahtarı gerekli. Desteklenenler: Gemini, Groq, OpenRouter, Mistral.',
    });
  }
  try {
    const account = createAiAccount(uid(req), body.provider, body.label, body.apiKey, body.model as string | undefined);
    return reply.code(201).send(account);
  } catch (error) {
    return reply.code(400).send({ error: 'INVALID_AI_ACCOUNT', message: (error as Error).message });
  }
});
app.delete('/ai-accounts/:id', async (req, reply) => {
  const id = (req.params as any).id;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) {
    return reply.code(400).send({ error: 'INVALID_AI_ACCOUNT_ID' });
  }
  return deleteAiAccount(uid(req), id)
    ? { deleted: true }
    : reply.code(404).send({ error: 'AI hesabı bulunamadı.' });
});

// ---- Sohbetler (cihazlar arası, kapatınca silinmez) ----
app.post('/chats', async (req, reply) => {
  const b = (req.body ?? {}) as { title?: string; repo?: string };
  if (b.repo && !repoRe.test(b.repo)) return reply.code(400).send({ error: 'repo biçimi: sahip/depo' });
  return createChat(uid(req), b.title, b.repo);
});
app.get('/chats', async (req) => listChats(uid(req)).map(c => ({ id: c.id, title: c.title, repo: c.repo, updatedAt: c.updatedAt })));
app.get('/chats/:id', async (req, reply) => {
  const c = getChat((req.params as any).id);
  return c && c.userId === uid(req) ? c : reply.code(404).send({ error: 'Sohbet yok' });
});
app.get('/chats/:id/tasks', async (req, reply) => {
  const c = getChat((req.params as any).id);
  return c && c.userId === uid(req) ? tasksOfChat(c.id) : reply.code(404).send({ error: 'Sohbet yok' });
});
app.delete('/chats/:id', async (req, reply) => {
  const c = getChat((req.params as any).id);
  if (!c || c.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet yok' });
  deleteChat(c.id); return { deleted: true };
});

function sharedTaskView(t: any) {
  return {
    id: t.id, chatId: t.chatId, mode: t.mode, prompt: t.prompt,
    providers: t.providers, status: t.status, result: t.result,
    error: t.error, events: t.events ?? [], createdAt: t.createdAt,
    updatedAt: t.updatedAt, commit: t.commit, readOnly: t.readOnly,
  };
}
async function assertSharedProjectAccess(chat: Chat, edit: boolean, autoCommit: boolean) {
  if (!chat.repo) return;
  const [owner, repo] = chat.repo.split('/');
  const access = await getAccess(owner, repo, chat.userId);
  if ((edit || autoCommit) && !access.canWrite) {
    throw new Error('Proje sahibi bu GitHub deposuna yazma izni vermemiş. Dosya düzenleme/commit isteği reddedildi.');
  }
}
function launchSharedTask(chat: Chat, input: {
  prompt: string; providers: string[]; mode: Mode; manager?: string;
  subtasks?: { provider: string; prompt: string }[];
  edit: boolean; autoCommit: boolean; requesterName: string; shareId: string;
}) {
  const task = createTask({
    chatId: chat.id, userId: chat.userId, mode: input.mode,
    prompt: input.prompt, repo: chat.repo, providers: input.providers,
    manager: input.manager,
    historyLen: chat.messages.length, edit: input.edit || input.autoCommit,
    autoCommit: input.autoCommit, peerQuestions: true, generalQuestions: false,
    subtasks: (input.subtasks ?? []).map((sub, index) => ({
      id: 's' + index, provider: sub.provider, prompt: sub.prompt, status: 'queued' as const,
    })),
  });
  addMessage(chat, {
    role: 'user',
    content: '[Paylaşılan proje isteği · ' + input.requesterName + '] ' + input.prompt,
  });
  addRoomMessage({
    chatId: chat.id, senderId: 'system', senderName: 'Dev Platform',
    senderRole: 'system',
    content: input.requesterName + ' için AI görevi başlatıldı · ' + task.id.slice(0, 8),
  });
  flushStore();
  enqueue(task.id);
  return task;
}

// Proje sahibinin davet bağlantıları ve canlı sohbeti.
app.get('/chats/:id/collaboration', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  return {
    chat: { id: chat.id, title: chat.title, repo: chat.repo },
    messages: listRoomMessages(chat.id),
    shares: listChatShares(chat.id, uid(req)),
    permissionRequests: listAiPermissionRequests(chat.id),
    tasks: tasksOfChat(chat.id).map(sharedTaskView),
  };
});
app.post('/chats/:id/room/messages', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  const body = req.body as { content?: unknown } | null;
  if (!body || typeof body.content !== 'string' || !body.content.trim() || body.content.length > 12000)
    return reply.code(400).send({ error: 'Mesaj boş olamaz ve 12.000 karakteri aşamaz.' });
  return addRoomMessage({
    chatId: chat.id, senderId: uid(req), senderName: getUser(uid(req))?.name ?? 'Proje sahibi',
    senderRole: 'owner', content: body.content.trim(),
  });
});
app.post('/chats/:id/shares', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  const body = req.body as { label?: unknown; permissions?: unknown; expiresInHours?: unknown } | null;
  const allowed = ['view', 'chat', 'ai'];
  if (body?.permissions !== undefined &&
      (!Array.isArray(body.permissions) || body.permissions.length > 3 ||
       body.permissions.some(p => typeof p !== 'string' || !allowed.includes(p))))
    return reply.code(400).send({ error: 'Paylaşım izinleri geçersiz.' });
  if (body?.label !== undefined && (typeof body.label !== 'string' || body.label.length > 80))
    return reply.code(400).send({ error: 'Bağlantı adı en fazla 80 karakter olabilir.' });
  if (body?.expiresInHours !== undefined &&
      (!Number.isSafeInteger(body.expiresInHours) || (body.expiresInHours as number) < 1 || (body.expiresInHours as number) > 720))
    return reply.code(400).send({ error: 'Bağlantı süresi 1-720 saat arasında olmalı.' });
  try {
    const created = createChatShare({
      chatId: chat.id, ownerId: uid(req),
      label: body?.label as string | undefined,
      permissions: body?.permissions as any,
      expiresInHours: body?.expiresInHours as number | undefined,
    });
    return reply.code(201).send({
      ...created.share,
      url: '/collaboration?share=' + encodeURIComponent(created.token),
    });
  } catch (error) {
    return reply.code(400).send({ error: (error as Error).message });
  }
});
app.delete('/chats/:id/shares/:shareId', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  const { shareId } = req.params as any;
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  return revokeChatShare(chat.id, uid(req), shareId)
    ? { revoked: true }
    : reply.code(404).send({ error: 'Aktif davet bağlantısı bulunamadı.' });
});
app.post('/chats/:id/permissions/:requestId/decision', async (req, reply) => {
  const chat = getChat((req.params as any).id);
  const { requestId } = req.params as any;
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı.' });
  const body = req.body as { choiceId?: unknown } | null;
  if (!body || typeof body.choiceId !== 'string') return reply.code(400).send({ error: 'İzin seçeneği gerekli.' });
  const pending = getAiPermissionRequest(requestId);
  if (!pending || pending.chatId !== chat.id || pending.ownerId !== uid(req) || pending.status !== 'pending')
    return reply.code(404).send({ error: 'Bekleyen izin isteği bulunamadı.' });
  const choice = pending.choices.find(item => item.id === body.choiceId);
  if (!choice) return reply.code(400).send({ error: 'Seçilen izin seçeneği bu isteğe ait değil.' });
  if (choice.effect !== 'deny') {
    try { await assertSharedProjectAccess(chat, pending.edit, pending.autoCommit); }
    catch (error) { return reply.code(403).send({ error: (error as Error).message }); }
  }
  const decision = decideAiPermissionRequest(requestId, chat.id, uid(req), body.choiceId);
  if (!decision) return reply.code(409).send({ error: 'İzin isteği başka bir işlem tarafından yanıtlandı.' });
  if (decision.effect === 'deny') {
    addRoomMessage({
      chatId: chat.id, senderId: 'system', senderName: 'Dev Platform',
      senderRole: 'system', content: pending.requesterName + ' tarafından istenen AI görevi reddedildi.',
    });
    return { status: 'denied' };
  }
  try {
    const task = launchSharedTask(chat, pending);
    attachPermissionTask(pending.id, task.id);
    return { status: 'approved', effect: decision.effect, task: sharedTaskView(task) };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: 'İzin verildi ancak görev başlatılamadı. Proje sahibinin sunucu kayıtlarını kontrol etmesi gerekiyor.' });
  }
});

// Özel davet bağlantısı: sadece bağlantıdaki sohbet izinleri kadar erişim verir.
app.get('/share/:token', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  const chat = share ? getChat(share.chatId) : undefined;
  if (!share || !chat) return reply.code(404).send({ error: 'Davet bağlantısı geçersiz, iptal edilmiş veya süresi dolmuş.' });
  return {
    chat: { id: chat.id, title: chat.title, repo: chat.repo },
    share: { id: share.id, label: share.label, permissions: share.permissions, expiresAt: share.expiresAt },
    messages: listRoomMessages(chat.id),
    providers: listProviders(chat.userId).filter(p => p.available).map(p => ({ id: p.id, label: p.label, kind: p.kind })),
    permissionRequests: listSharePermissionRequests(chat.id, share.id),
  };
});
app.get('/share/:token/messages', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('view')) return reply.code(404).send({ error: 'Davet bağlantısı geçersiz veya erişim izni yok.' });
  const after = Number((req.query as any).after ?? 0);
  if (!Number.isSafeInteger(after) || after < 0) return reply.code(400).send({ error: 'Mesaj imleci geçersiz.' });
  return { messages: listRoomMessages(share.chatId, after) };
});
app.post('/share/:token/messages', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('chat')) return reply.code(403).send({ error: 'Bu davet bağlantısı sohbet yazma izni içermiyor.' });
  const body = req.body as { name?: unknown; content?: unknown } | null;
  if (!body || typeof body.content !== 'string' || !body.content.trim() || body.content.length > 12000 ||
      (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 80)))
    return reply.code(400).send({ error: 'Geçerli bir ad ve 12.000 karakterden kısa mesaj gerekli.' });
  const message = addRoomMessage({
    chatId: share.chatId, senderId: 'share:' + share.id,
    senderName: typeof body.name === 'string' ? body.name.trim() : 'Davetli',
    senderRole: 'guest', content: body.content.trim(),
  });
  return reply.code(201).send(message);
});
app.get('/share/:token/tasks', async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('ai')) return reply.code(403).send({ error: 'Bu davet bağlantısı AI erişimi içermiyor.' });
  const taskIds = new Set(listSharePermissionRequests(share.chatId, share.id).map(r => r.taskId).filter(Boolean));
  const tasks = tasksOfChat(share.chatId).filter(t => taskIds.has(t.id)).map(sharedTaskView);
  return { tasks, permissionRequests: listSharePermissionRequests(share.chatId, share.id) };
});
app.post('/share/:token/tasks', {
  preHandler: rateLimit('shared-ai-request', 10, 10 * 60 * 1000, 'Çok fazla AI isteği. Biraz sonra tekrar dene.'),
}, async (req, reply) => {
  const share = resolveChatShare((req.params as any).token);
  if (!share || !share.permissions.includes('ai')) return reply.code(403).send({ error: 'Bu davet bağlantısı AI isteği gönderme izni içermiyor.' });
  const chat = getChat(share.chatId);
  if (!chat) return reply.code(404).send({ error: 'Proje sohbeti bulunamadı.' });
  const body = req.body as { name?: unknown; prompt?: unknown; providers?: unknown; mode?: unknown; edit?: unknown; autoCommit?: unknown } | null;
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const providers = body?.providers;
  const mode = body?.mode ?? 'team';
  const edit = body?.edit === true;
  const autoCommit = body?.autoCommit === true;
  const requesterName = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Davetli';
  if (!prompt || prompt.length > 30000 || !Array.isArray(providers) || !providers.length || providers.length > 16 ||
      providers.some(p => typeof p !== 'string' || !/^[a-z][a-z0-9:_-]{0,79}$/i.test(p)) ||
      (mode !== 'single' && mode !== 'team') || (autoCommit && !edit))
    return reply.code(400).send({ error: 'Geçerli görev metni, AI hesapları ve çalışma modu gerekli.' });
  if (mode === 'single' && providers.length !== 1) return reply.code(400).send({ error: 'Tekli modda bir AI seçilmeli.' });
  if (new Set(providers).size !== providers.length) return reply.code(400).send({ error: 'Aynı AI bağlantısı birden fazla seçilemez.' });
  const available = listProviders(chat.userId);
  const unavailable = providers.filter(id => !available.some(p => p.id === id && p.available));
  if (unavailable.length) return reply.code(409).send({ error: 'Proje sahibinin seçilen AI bağlantılarından bazıları hazır değil.', unavailable });
  const capability = autoCommit ? 'github.commit' : edit ? 'project.edit' : 'ai.run';
  try {
    await assertSharedProjectAccess(chat, edit, autoCommit);
    if (hasPermanentAiGrant(share.id, capability)) {
      // Keep an approval/task record even for remembered permission so the
      // invited participant can see this task and its live response history.
      const request = createAiPermissionRequest({
        chatId: chat.id, ownerId: chat.userId, shareId: share.id,
        requesterId: 'share:' + share.id, requesterName, prompt, providers,
        mode: mode as 'single' | 'team', capability, edit, autoCommit,
      });
      const choice = request.choices.find(item => item.effect === 'always')!;
      const decision = decideAiPermissionRequest(request.id, chat.id, chat.userId, choice.id)!;
      const task = launchSharedTask(chat, request);
      attachPermissionTask(request.id, task.id);
      return reply.code(202).send({ status: 'started', effect: decision.effect, task: sharedTaskView(task) });
    }
    const request = createAiPermissionRequest({
      chatId: chat.id, ownerId: chat.userId, shareId: share.id,
      requesterId: 'share:' + share.id, requesterName, prompt, providers,
      mode: mode as 'single' | 'team', capability, edit, autoCommit,
    });
    addRoomMessage({
      chatId: chat.id, senderId: 'share:' + share.id, senderName: requesterName,
      senderRole: 'guest', content: 'AI izin isteği: ' + prompt,
    });
    return reply.code(202).send({ status: 'approval_required', request });
  } catch (error) {
    return reply.code(403).send({ error: (error as Error).message });
  }
});

// ---- Görevler ----
app.post('/chats/:id/tasks', {
  preHandler: rateLimit('create-task', 30, 10 * 60 * 1000, 'Çok fazla görev gönderildi. Birkaç dakika sonra tekrar dene.'),
}, async (req, reply) => {
  const chat = getChat((req.params as any).id);
  if (!chat || chat.userId !== uid(req)) return reply.code(404).send({ error: 'Sohbet bulunamadı' });

  const raw = req.body as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return reply.code(400).send({ error: 'INVALID_TASK', message: 'Görev bilgileri geçersiz.' });
  }

  const modes: Mode[] = ['single', 'team', 'split', 'manager'];
  if (typeof raw.mode !== 'string' || !modes.includes(raw.mode as Mode)) {
    return reply.code(400).send({ error: 'INVALID_MODE', message: 'Çalışma modunu seç: Tekli, Birlikte, Farklı görevler veya Yönetici.' });
  }
  const mode = raw.mode as Mode;
  const clientRequestId = raw.clientRequestId;
  if (clientRequestId !== undefined &&
      (typeof clientRequestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(clientRequestId))) {
    return reply.code(400).send({ error: 'INVALID_CLIENT_REQUEST_ID', message: 'Gönderim kimliği geçersiz.' });
  }
  if (typeof clientRequestId === 'string') {
    const existing = findTaskByClientRequest(uid(req), chat.id, clientRequestId);
    if (existing) {
      // Recover an in-memory task if the previous attempt failed while
      // persisting it, and make sure queued work is actually scheduled.
      if (existing.status === 'queued') {
        flushStore();
        enqueue(existing.id);
      }
      return reply.code(202).send(existing);
    }
  }
  const providerId = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-z][a-z0-9:_-]{0,79}$/i.test(value);

  if (raw.repo !== undefined && typeof raw.repo !== 'string') {
    return reply.code(400).send({ error: 'INVALID_REPOSITORY', message: 'GitHub deposu metin olmalı.' });
  }
  if (raw.topic !== undefined && typeof raw.topic !== 'string') {
    return reply.code(400).send({ error: 'INVALID_TOPIC' });
  }
  if (raw.branch !== undefined && typeof raw.branch !== 'string') {
    return reply.code(400).send({ error: 'INVALID_BRANCH' });
  }

  const promptValue = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
  const repoValue = typeof raw.repo === 'string' && raw.repo.trim() ? raw.repo.trim() : chat.repo;
  const topicValue = typeof raw.topic === 'string' ? raw.topic.trim() : '';
  const branchValue = typeof raw.branch === 'string' ? raw.branch.trim() : '';

  if (repoValue && (repoValue.length > 200 || !repoRe.test(repoValue))) {
    return reply.code(400).send({ error: 'INVALID_REPOSITORY', message: 'GitHub deposu sahip/depo biçiminde olmalı.' });
  }
  if (topicValue.length > 300 || branchValue.length > 200) {
    return reply.code(400).send({ error: 'TASK_FIELD_TOO_LONG', message: 'Konu veya dal adı çok uzun.' });
  }
  if (raw.edit !== undefined && typeof raw.edit !== 'boolean') {
    return reply.code(400).send({ error: 'INVALID_EDIT_OPTION' });
  }
  if (raw.autoCommit !== undefined && typeof raw.autoCommit !== 'boolean') {
    return reply.code(400).send({ error: 'INVALID_COMMIT_OPTION' });
  }
  if (raw.peerQuestions !== undefined && typeof raw.peerQuestions !== 'boolean') {
    return reply.code(400).send({ error: 'INVALID_PEER_QUESTION_OPTION' });
  }
  if (raw.generalQuestions !== undefined && typeof raw.generalQuestions !== 'boolean') {
    return reply.code(400).send({ error: 'INVALID_GENERAL_QUESTION_OPTION' });
  }
  if (raw.files !== undefined &&
      (!Array.isArray(raw.files) || raw.files.length > 30 ||
       raw.files.some(file => typeof file !== 'string' || !file.trim() || file.length > 500))) {
    return reply.code(400).send({ error: 'INVALID_CONTEXT_FILES', message: 'En fazla 30 geçerli dosya yolu seçebilirsin.' });
  }

  let providers: string[];
  let subtasks: { provider: string; prompt: string }[] = [];
  if (mode === 'split') {
    if (!Array.isArray(raw.subtasks) || raw.subtasks.length < 1 || raw.subtasks.length > 16 ||
        raw.subtasks.some(item => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
          const sub = item as Record<string, unknown>;
          return !providerId(sub.provider) || typeof sub.prompt !== 'string' ||
            !sub.prompt.trim() || sub.prompt.length > 30000;
        })) {
      return reply.code(400).send({
        error: 'INVALID_SUBTASKS',
        message: 'Farklı görevler modunda 1-16 satır sağlayıcı-kimliği: görev biçiminde olmalı.',
      });
    }
    subtasks = raw.subtasks as { provider: string; prompt: string }[];
    providers = subtasks.map(item => item.provider);
  } else {
    if (raw.providers !== undefined &&
        (!Array.isArray(raw.providers) || raw.providers.length > 16 || raw.providers.some(id => !providerId(id)))) {
      return reply.code(400).send({ error: 'INVALID_PROVIDERS', message: 'Bir görevde en fazla 16 AI katılımcısı seçebilirsin.' });
    }
    providers = raw.providers === undefined
      ? [firstApiProvider(uid(req))?.id ?? ''].filter(Boolean)
      : raw.providers as string[];
    if (!promptValue || promptValue.length > 30000) {
      return reply.code(400).send({
        error: 'INVALID_PROMPT',
        message: 'Görev mesajı boş olamaz ve 30.000 karakteri aşamaz.',
      });
    }
  }

  if (!providers.length) {
    return reply.code(400).send({
      error: 'NO_PROVIDER_SELECTED',
      message: 'Henüz hazır bir yapay zekâ seçilmedi. Sağlayıcı kartlarından en az birini işaretle; web sağlayıcıları için Chrome eklentisi bağlı ve ilgili AI sitesinde oturum açık olmalı.',
    });
  }
  if (mode === 'single' && providers.length !== 1) {
    return reply.code(400).send({ error: 'SINGLE_REQUIRES_ONE_PROVIDER', message: 'Tekli modda yalnızca bir yapay zekâ seç.' });
  }
  if (new Set(providers).size !== providers.length) {
    return reply.code(400).send({ error: 'DUPLICATE_PROVIDERS', message: 'Aynı bağlantıyı bir görevde iki kez seçme. Aynı AI sağlayıcısının farklı hesaplarını birlikte kullanabilirsin.' });
  }

  if (raw.manager !== undefined && typeof raw.manager !== 'string') {
    return reply.code(400).send({ error: 'INVALID_MANAGER' });
  }
  const manager = typeof raw.manager === 'string' && raw.manager.trim() ? raw.manager.trim() : undefined;
  if (manager && !providerId(manager)) {
    return reply.code(400).send({ error: 'INVALID_MANAGER' });
  }
  if (mode === 'manager' && (!manager || providers.filter(id => id !== manager).length < 1)) {
    return reply.code(400).send({
      error: 'MANAGER_REQUIRES_WORKERS',
      message: 'Yönetici modunda bir yönetici AI ve en az bir farklı çalışan AI seçmelisin.',
    });
  }
  if (new Set([...providers, ...(manager ? [manager] : [])]).size > 16) {
    return reply.code(400).send({ error: 'TOO_MANY_PARTICIPANTS', message: 'Yönetici dahil bir görevde en fazla 16 AI katılımcısı olabilir.' });
  }

  const catalog = listProviders(uid(req));
  const requestedProviders = [...providers, ...(manager ? [manager] : [])];
  const unavailable = [...new Set(requestedProviders)].filter(id =>
    !catalog.some(provider => provider.id === id && provider.available)
  );
  if (unavailable.length) {
    return reply.code(409).send({
      error: 'PROVIDERS_NOT_READY',
      message: 'Seçilen sağlayıcılardan bazıları hazır değil. Chrome eklentisinin etkin, tokenının güncel ve AI sitesinde oturumun açık olduğundan emin ol.',
      unavailable,
      hint: 'Eklenti ayarlarında sunucu adresini ve anahtarı kontrol et; ardından sağlayıcıları yenile.',
    });
  }

  const prompt = mode === 'split'
    ? subtasks.map(sub => `${sub.provider}: ${sub.prompt.trim()}`).join('\\n')
    : promptValue;
  const task = createTask({
    chatId: chat.id,
    userId: chat.userId,
    mode,
    shareId: 'owner:' + chat.id,
    requesterName: getUser(uid(req))?.name ?? 'Proje sahibi',
    prompt,
    repo: repoValue,
    branch: branchValue || undefined,
    topic: topicValue || undefined,
    providers,
    manager,
    historyLen: chat.messages.length,
    files: raw.files as string[] | undefined,
    edit: raw.edit === true || raw.autoCommit === true,
    autoCommit: raw.autoCommit === true,
    clientRequestId: typeof clientRequestId === 'string' ? clientRequestId : undefined,
    peerQuestions: raw.peerQuestions !== false,
    generalQuestions: raw.generalQuestions === true,
    subtasks: mode === 'split'
      ? subtasks.map((sub, index) => ({
          id: `s${index}`,
          provider: sub.provider,
          prompt: sub.prompt.trim(),
          status: 'queued' as const,
        }))
      : [],
  });

  addMessage(chat, { role: 'user', content: prompt });
  // A 202 response means both the task and its user message are on disk.
  // Do not acknowledge a task that only exists in the debounce buffer.
  flushStore();
  enqueue(task.id);
  return reply.code(202).send(task);
});
app.get('/tasks/:id', async (req, reply) => {
  const t = getTask((req.params as any).id);
  return t && t.userId === uid(req) ? t : reply.code(404).send({ error: 'Görev yok' });
});
app.get('/tasks/:id/events', async (req, reply) => {
  const t = getTask((req.params as any).id);
  if (!t || t.userId !== uid(req)) return reply.code(404).send({ error: 'Görev yok' });
  const rawAfter = Number((req.query as any).after ?? 0);
  if (!Number.isSafeInteger(rawAfter) || rawAfter < 0) {
    return reply.code(400).send({ error: 'INVALID_EVENT_CURSOR', message: 'Olay sıra numarası geçersiz.' });
  }
  const events = (t.events ?? []).filter(event => event.sequence > rawAfter);
  return {
    taskId: t.id,
    chatId: t.chatId,
    status: t.status,
    events,
    lastSequence: (t.events ?? []).at(-1)?.sequence ?? rawAfter,
  };
});

// ---- Chrome eklentisi köprüsü ----
app.post('/bridge/heartbeat', async (req, reply) => {
  const body = req.body as { sites?: unknown } | null;
  if (!body || !Array.isArray(body.sites) || body.sites.length > BRIDGE_SITES.length ||
      body.sites.some(site => !isBridgeSite(site))) {
    return reply.code(400).send({ error: 'INVALID_BRIDGE_SITES', message: 'Chrome eklentisi geçerli AI site listesini göndermeli.' });
  }
  touchBridge(uid(req), bridgeInstanceId(req), (req as any).bridgeInstanceLabel, body.sites as string[]);
  return { ok: true, sites: body.sites, instanceId: bridgeInstanceId(req), label: (req as any).bridgeInstanceLabel };
});
app.get('/bridge/pull', async (req, reply) => {
  const rawSites = String((req.query as any).sites ?? '');
  const sites = rawSites ? rawSites.split(',').filter(Boolean) : [];
  if (sites.length > BRIDGE_SITES.length || sites.some(site => !isBridgeSite(site))) {
    return reply.code(400).send({ error: 'INVALID_BRIDGE_SITES' });
  }
  const job = pullBridge(uid(req), bridgeInstanceId(req), sites);
  return job ?? reply.code(204).send();
});
app.post('/bridge/push', async (req, reply) => {
  const body = req.body as { id?: unknown; text?: unknown; error?: unknown } | null;
  if (!body || typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id) ||
      (body.text !== undefined && (typeof body.text !== 'string' || body.text.length > 100000)) ||
      (body.error !== undefined && (typeof body.error !== 'string' || body.error.length > 2000)) ||
      (body.text === undefined && body.error === undefined)) {
    return reply.code(400).send({ error: 'INVALID_BRIDGE_RESULT' });
  }
  return pushBridge(uid(req), bridgeInstanceId(req), body.id, typeof body.text === 'string' ? body.text : '', body.error as string | undefined)
    ? { ok: true }
    : reply.code(404).send({ error: 'İş bulunamadı, henüz alınmadı veya zaman aşımına uğradı.' });
});

// ---- GitHub (proje verisini çek, değişiklikleri anlık aktar) ----
app.get('/github/:owner/:repo/access', async (req) => {
  const { owner, repo } = req.params as any; return getAccess(owner, repo, uid(req));
});
app.get('/github/:owner/:repo/tree', async (req) => {
  const { owner, repo } = req.params as any;
  const ref = (req.query as any).ref ?? (await getAccess(owner, repo, uid(req))).defaultBranch;
  return getTree(owner, repo, ref, uid(req));
});
app.get('/github/:owner/:repo/file', async (req, reply) => {
  const { owner, repo } = req.params as any; const q = req.query as any;
  if (typeof q.path !== 'string' || !q.path) return reply.code(400).send({ error: 'path parametresi gerekli' });
  const ref = q.ref ?? (await getAccess(owner, repo, uid(req))).defaultBranch;
  return getFile(owner, repo, q.path, ref, uid(req));
});
app.post('/github/:owner/:repo/commit', {
  preHandler: rateLimit('github-commit', 12, 60 * 1000, 'Çok sık GitHub commit isteği gönderildi. Bir dakika sonra tekrar dene.'),
}, async (req, reply) => {
  const { owner, repo } = req.params as any;
  const b = req.body as { branch?: string; message?: string; files?: { path: string; content: string | null }[] };
  if (!b || typeof b.message !== 'string' || !b.message.trim() || b.message.length > 200 ||
      !Array.isArray(b.files) || b.files.length < 1 || b.files.length > 30 ||
      b.files.some(f => !f || typeof f.path !== 'string' || f.path.length > 500 ||
        !(f.content === null || (typeof f.content === 'string' && f.content.length <= 1000000))))
    return reply.code(400).send({ error: 'message ve 1-30 geçerli files girdisi gerekli.' });
  const acc = await getAccess(owner, repo, uid(req));
  const branch = b.branch ?? acc.defaultBranch;
  if (!acc.canWrite) {
    return reply.code(403).send({
      error: 'Bu depoya yazma yetkisi yok: sadece görüntüleme', readOnly: true, viewUrl: acc.viewUrl,
      fileUrls: b.files.map(f => fileUrl(owner, repo, branch, f.path)),
    });
  }
  return commitFiles(owner, repo, branch, b.message, b.files, uid(req));
});

resumeUnfinished();
await app.listen({ port: config.port, host: config.host });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'Dev Platform gracefully shutting down');
  closeBridge();
  try {
    await app.close();
  } finally {
    flushStore();
    process.exit(0);
  }
}
process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
