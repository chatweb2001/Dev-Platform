import test from 'node:test';
import assert from 'node:assert/strict';
import { closeBridge, isBridgeConnected, listBridgeInstances, pullBridge, pushBridge, submitBridge, touchBridge, waitForBridgePull } from './bridge.js';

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

test('one Chrome account can deliver different sites concurrently but never two prompts to one site', async t => {
  t.after(() => closeBridge());

  touchBridge('owner-a', accountA, 'Mixed profile', ['chatgpt', 'claude']);
  const firstResult = submitBridge('owner-a', 'chatgpt', 'ChatGPT prompt', {}, accountA);
  const secondResult = submitBridge('owner-a', 'claude', 'Claude prompt', {}, accountA);
  const thirdResult = submitBridge('owner-a', 'chatgpt', 'Second ChatGPT prompt', {}, accountA);

  const first = pullBridge('owner-a', accountA, ['chatgpt', 'claude']);
  assert.ok(first);
  assert.equal(first.site, 'chatgpt');

  const second = pullBridge('owner-a', accountA, ['chatgpt', 'claude']);
  assert.ok(second);
  assert.equal(second.site, 'claude');

  // Both sites are currently in use, so neither may receive a second prompt.
  assert.equal(pullBridge('owner-a', accountA, ['chatgpt', 'claude']), null);

  assert.equal(pushBridge('owner-a', accountA, first.id, 'ChatGPT answer'), true);
  // Retrying a push whose first response was lost must remain safe.
  assert.equal(pushBridge('owner-a', accountA, first.id, 'ChatGPT answer'), true);
  assert.equal(await firstResult, 'ChatGPT answer');

  // As soon as the ChatGPT tab is free, its next queued prompt can be claimed.
  const third = pullBridge('owner-a', accountA, ['chatgpt']);
  assert.ok(third);
  assert.equal(third.prompt, 'Second ChatGPT prompt');

  assert.equal(pushBridge('owner-a', accountA, second.id, 'Claude answer'), true);
  assert.equal(pushBridge('owner-a', accountA, third.id, 'Second ChatGPT answer'), true);
  assert.equal(await secondResult, 'Claude answer');
  assert.equal(await thirdResult, 'Second ChatGPT answer');
});


test('long polling wakes as soon as a new task is queued for this extension account', async t => {
  t.after(() => closeBridge());
  const account = '33333333-3333-4333-8333-333333333333';
  touchBridge('owner-long-poll', account, 'Shared project member', ['chatgpt', 'claude']);

  const waitingPull = waitForBridgePull('owner-long-poll', account, ['chatgpt', 'claude'], 5000);
  const result = submitBridge('owner-long-poll', 'claude', 'Answer the project question', {}, account);
  const job = await waitingPull;

  assert.ok(job);
  assert.equal(job.site, 'claude');
  assert.equal(job.prompt, 'Answer the project question');
  assert.equal(pushBridge('owner-long-poll', account, job.id, 'Delivered immediately'), true);
  assert.equal(await result, 'Delivered immediately');
});

test('long polling returns empty when no task arrives before its timeout', async t => {
  t.after(() => closeBridge());
  const account = '44444444-4444-4444-8444-444444444444';
  touchBridge('owner-long-poll-timeout', account, 'Idle profile', ['gemini']);
  assert.equal(await waitForBridgePull('owner-long-poll-timeout', account, ['gemini'], 10), null);
});
