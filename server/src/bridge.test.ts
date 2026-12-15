import test from 'node:test';
import assert from 'node:assert/strict';
import { closeBridge, isBridgeConnected, pullBridge, pushBridge, submitBridge } from './bridge.js';

test('bridge jobs are scoped to their owner and can only be completed after claim', async t => {
  t.after(() => closeBridge());

  const result = submitBridge('owner-a', 'chatgpt', 'Test prompt', {});
  assert.equal(isBridgeConnected('owner-a', 'chatgpt'), false);
  assert.equal(pullBridge('owner-b', ['chatgpt']), null);

  // A result cannot be pushed until the owner extension has claimed the job.
  const pendingId = '00000000-0000-4000-8000-000000000000';
  assert.equal(pushBridge('owner-a', pendingId, 'wrong job'), false);

  const job = pullBridge('owner-a', ['chatgpt']);
  assert.ok(job);
  assert.equal(job.site, 'chatgpt');
  assert.equal(job.prompt, 'Test prompt');
  assert.equal(isBridgeConnected('owner-a', 'chatgpt'), true);
  assert.equal(pushBridge('owner-b', job.id, 'forbidden result'), false);
  assert.equal(pushBridge('owner-a', job.id, 'Bridge response'), true);
  assert.equal(await result, 'Bridge response');
});

test('bridge rejects unknown sites and empty or oversized prompts', async () => {
  await assert.rejects(submitBridge('owner-a', 'unknown-site', 'hello', {}));
  await assert.rejects(submitBridge('owner-a', 'chatgpt', '   ', {}));
  await assert.rejects(submitBridge('owner-a', 'chatgpt', 'x'.repeat(30001), {}));
});
