import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Use a dedicated collaboration DB; never touch a developer's real project data.
const dataDir = mkdtempSync(path.join(tmpdir(), 'dev-platform-collaboration-test-'));
process.env.DATA_DIR = dataDir;
const collaboration = await import('./collaboration.js');
after(() => rmSync(dataDir, { recursive: true, force: true }));

test('private invite tokens are hashed, permissions are enforced, and revocation is immediate', () => {
  const created = collaboration.createChatShare({
    chatId: 'chat-one', ownerId: 'owner-one', permissions: ['view', 'chat', 'ai'], expiresInHours: 24,
  });
  assert.notEqual(created.share.id, created.token);
  assert.equal(collaboration.resolveChatShare(created.token)?.id, created.share.id);

  const member = collaboration.joinChatShare(created.token, 'guest-one', 'Guest One');
  assert.equal(member?.userId, 'guest-one');
  assert.equal(collaboration.isShareMember(created.share.id, 'guest-one'), true);
  assert.equal(collaboration.listShareMembers(created.share.id).length, 1);

  assert.equal(collaboration.revokeChatShare('chat-one', 'wrong-owner', created.share.id), false);
  assert.equal(collaboration.revokeChatShare('chat-one', 'owner-one', created.share.id), true);
  assert.equal(collaboration.resolveChatShare(created.token), null);
  assert.equal(collaboration.isShareMember(created.share.id, 'guest-one'), false);
});

test('room messages have monotonic sequence numbers and can be polled incrementally', () => {
  const first = collaboration.addRoomMessage({
    chatId: 'chat-messages', senderId: 'guest', senderName: 'Guest',
    senderRole: 'guest', content: 'First',
  });
  const second = collaboration.addRoomMessage({
    chatId: 'chat-messages', senderId: 'ai', senderName: 'ChatGPT',
    senderRole: 'ai', content: 'Second',
  });
  assert.equal(second.sequence, first.sequence + 1);
  assert.deepEqual(collaboration.listRoomMessages('chat-messages', first.sequence).map(m => m.content), ['Second']);
  assert.throws(() => collaboration.addRoomMessage({
    chatId: 'chat-messages', senderId: 'guest', senderName: 'Guest',
    senderRole: 'guest', content: ' '.repeat(2),
  }));
});

test('AI permission options are kept in their original order and with exact visible labels', () => {
  const labels = [
    ' A seçeneği ',
    'Yalnızca bu dosyayı oku',
    'Proje sahibinin önerdiği biçimde devam et',
    'Her zaman izin ver',
    'Hayır, işlemi durdur',
  ];
  const request = collaboration.createAiPermissionRequest({
    chatId: 'chat-permissions', ownerId: 'owner-permissions',
    shareId: 'share-permissions', requesterId: 'web:chatgpt:legacy',
    requesterName: 'ChatGPT', prompt: 'Update a file',
    question: 'Dosyada değişiklik yapmama izin verir misin?',
    providers: ['web:chatgpt:legacy'], mode: 'single',
    capability: 'project.edit', edit: true,
    choices: labels.map((label, index) => ({
      id: 'choice-' + index, label,
      effect: index === 3 ? 'always' : index === 4 ? 'deny' : 'once',
    })),
  });
  assert.deepEqual(request.choices.map(c => c.label), labels);
  assert.deepEqual(collaboration.getAiPermissionRequest(request.id)?.choices.map(c => c.label), labels);
  assert.equal(collaboration.listAiPermissionRequests('chat-permissions').length, 1);
});

test('once, always, and deny choices enforce the intended scope and cannot be replayed', () => {
  const makeRequest = (id: string) => collaboration.createAiPermissionRequest({
    chatId: 'chat-decisions', ownerId: 'owner-decisions', shareId: 'share-decisions',
    requesterId: 'ai-provider', requesterName: 'AI', prompt: 'Perform task',
    providers: ['ai-provider'], mode: 'single', capability: 'project.edit',
    choices: [
      { id: 'once', label: 'Bir kez devam et', effect: 'once' },
      { id: 'always', label: 'Bu davette her zaman izin ver', effect: 'always' },
      { id: 'deny', label: 'İşlemi reddet', effect: 'deny' },
    ],
  });

  const once = makeRequest('once');
  const onceDecision = collaboration.decideAiPermissionRequest(once.id, once.chatId, once.ownerId, 'once');
  assert.equal(onceDecision?.effect, 'once');
  assert.equal(collaboration.hasPermanentAiGrant('share-decisions', 'project.edit'), false);
  assert.equal(collaboration.decideAiPermissionRequest(once.id, once.chatId, once.ownerId, 'once'), null);

  const always = makeRequest('always');
  assert.equal(collaboration.decideAiPermissionRequest(always.id, always.chatId, always.ownerId, 'always')?.effect, 'always');
  assert.equal(collaboration.hasPermanentAiGrant('share-decisions', 'project.edit'), true);
  assert.equal(collaboration.hasPermanentAiGrant('share-decisions', 'github.commit'), false);

  const denied = makeRequest('deny');
  assert.equal(collaboration.decideAiPermissionRequest(denied.id, denied.chatId, denied.ownerId, 'deny')?.effect, 'deny');
  assert.equal(denied.status, 'denied');
});

test('permission decisions are scoped to the correct project owner and known option', () => {
  const request = collaboration.createAiPermissionRequest({
    chatId: 'secure-chat', ownerId: 'secure-owner', shareId: 'secure-share',
    requesterId: 'ai', requesterName: 'AI', prompt: 'Question', providers: ['ai'],
    mode: 'single', capability: 'ai.run',
    choices: [{ id: 'yes', label: 'Devam et', effect: 'once' }],
  });
  assert.equal(collaboration.decideAiPermissionRequest(request.id, request.chatId, 'other-owner', 'yes'), null);
  assert.equal(collaboration.decideAiPermissionRequest(request.id, 'other-chat', request.ownerId, 'yes'), null);
  assert.equal(collaboration.decideAiPermissionRequest(request.id, request.chatId, request.ownerId, 'unknown'), null);
});
