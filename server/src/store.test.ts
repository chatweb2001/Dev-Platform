import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Isolate the JSON store so this test never touches a developer's real data.
const dataDir = mkdtempSync(path.join(tmpdir(), 'dev-platform-store-test-'));
process.env.DATA_DIR = dataDir;
const store = await import('./store.js');

test('client request IDs find the original task only for the same user and chat', t => {
  t.after(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  const userId = 'store-test-user';
  const chat = store.createChat(userId, 'Idempotency test');
  const clientRequestId = '33333333-3333-4333-8333-333333333333';
  const task = store.createTask({
    chatId: chat.id,
    userId,
    mode: 'single',
    prompt: 'Test prompt',
    providers: ['web:chatgpt:legacy'],
    historyLen: 0,
    subtasks: [],
    clientRequestId,
  });

  assert.equal(store.findTaskByClientRequest(userId, chat.id, clientRequestId)?.id, task.id);
  assert.equal(store.findTaskByClientRequest('another-user', chat.id, clientRequestId), undefined);
  assert.equal(store.findTaskByClientRequest(userId, 'another-chat', clientRequestId), undefined);

  // Flush and close the pending write before removing the isolated test folder.
  store.deleteChat(chat.id);
  store.flushStore();
});
