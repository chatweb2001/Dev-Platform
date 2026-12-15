import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAiAccount, deleteAiAccount, getAiAccount, listAiAccounts } from './ai-credentials.js';

test('AI API keys are stored encrypted and multiple accounts of one provider remain separate', () => {
  const userId = `test-user-${randomUUID()}`;
  const first = createAiAccount(userId, 'gemini', 'Gemini personal', 'test-gemini-key-12345678');
  const second = createAiAccount(userId, 'gemini', 'Gemini work', 'test-gemini-key-87654321');

  assert.notEqual(first.id, second.id);
  assert.equal(listAiAccounts(userId).length, 2);
  assert.equal('apiKey' in listAiAccounts(userId)[0], false);
  assert.equal(getAiAccount(userId, first.id)?.apiKey, 'test-gemini-key-12345678');
  assert.equal(getAiAccount(userId, second.id)?.apiKey, 'test-gemini-key-87654321');

  assert.equal(deleteAiAccount(userId, first.id), true);
  assert.equal(getAiAccount(userId, first.id), null);
  assert.equal(getAiAccount(userId, second.id)?.apiKey, 'test-gemini-key-87654321');
  assert.equal(deleteAiAccount(userId, second.id), true);
  assert.deepEqual(listAiAccounts(userId), []);
});

test('AI credential vault rejects invalid provider names and weak input', () => {
  const userId = `test-user-${randomUUID()}`;
  assert.throws(() => createAiAccount(userId, 'unknown' as any, 'Account', 'valid-test-api-key'));
  assert.throws(() => createAiAccount(userId, 'groq', '', 'valid-test-api-key'));
  assert.throws(() => createAiAccount(userId, 'groq', 'Account', 'short'));
});
