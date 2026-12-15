import test from 'node:test';
import assert from 'node:assert/strict';
import { closeBridge, isBridgeConnected, listBridgeInstances, pullBridge, pushBridge, submitBridge, touchBridge } from './bridge.js';

const accountA = '11111111-1111-4111-8111-111111111111';
const accountB = '22222222-2222-4222-8222-222222222222';

test('bridge jobs are scoped to the owner and the selected Chrome account instance', async t => {
  t.after(() => closeBridge());

  const result = submitBridge('owner-a', 'chatgpt', 'Test prompt', {}, accountA);
  assert.equal(isBridgeConnected('owner-a', 'chatgpt'), false);
  assert.equal(pullBridge('owner-b', accountA, ['chatgpt']), null);

  touchBridge('owner-a', accountA, 'ChatGPT personal', ['chatgpt']);
  touchBridge('owner-a', accountB, 'ChatGPT work', ['chatgpt']);
  assert.equal(isBridgeConnected('owner-a', 'chatgpt', accountA), true);
  assert.equal(listBridgeInstances('owner-a').length, 2);

  // The second account must not be able to claim the first account's task.
  assert.equal(pullBridge('owner-a', accountB, ['chatgpt']), null);
  const job = pullBridge('owner-a', accountA, ['chatgpt']);
  assert.ok(job);
  assert.equal(job.site, 'chatgpt');
  assert.equal(job.prompt, 'Test prompt');

  const pendingId = '00000000-0000-4000-8000-000000000000';
  assert.equal(pushBridge('owner-a', accountA, pendingId, 'wrong job'), false);
  assert.equal(pushBridge('owner-b', accountA, job.id, 'forbidden result'), false);
  assert.equal(pushBridge('owner-a', accountB, job.id, 'wrong account result'), false);
  assert.equal(pushBridge('owner-a', accountA, job.id, 'Bridge response'), true);
  assert.equal(await result, 'Bridge response');
});

test('bridge rejects unknown sites, invalid accounts, and empty or oversized prompts', async () => {
  await assert.rejects(submitBridge('owner-a', 'unknown-site', 'hello', {}, accountA));
  await assert.rejects(submitBridge('owner-a', 'chatgpt', 'hello', {}, 'not-an-account-id'));
  await assert.rejects(submitBridge('owner-a', 'chatgpt', '   ', {}, accountA));
  await assert.rejects(submitBridge('owner-a', 'chatgpt', 'x'.repeat(30001), {}, accountA));
});
