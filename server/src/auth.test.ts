import test from 'node:test';
import assert from 'node:assert/strict';
import { signOAuthState, signToken, verifyOAuthState, verifyToken } from './auth.js';

test('signed tokens round-trip only for supported token kinds', () => {
  for (const kind of ['session', 'extension', 'integration'] as const) {
    const token = signToken('user-123', kind, 60);
    assert.deepEqual(verifyToken(token), { uid: 'user-123', kind });
  }
});

test('invalid, modified and malformed tokens are rejected', () => {
  const token = signToken('user-123', 'extension', 60);
  const [body, signature] = token.split('.');
  const modifiedBody = (body[0] === 'A' ? 'B' : 'A') + body.slice(1);
  assert.equal(verifyToken('not-a-token'), null);
  assert.equal(verifyToken(token + '.extra'), null);
  assert.equal(verifyToken(modifiedBody + '.' + signature), null);
  assert.equal(verifyToken('x'.repeat(5000)), null);
});

test('token creation rejects unreasonable expiry values', () => {
  assert.throws(() => signToken('user-123', 'session', 0));
  assert.throws(() => signToken('user-123', 'session', 366 * 86400));
  assert.throws(() => signToken('', 'session', 60));
});

test('expired tokens are rejected', async () => {
  const token = signToken('user-expiring', 'session', 1);
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(verifyToken(token), null);
});

test('GitHub OAuth state is single-use and cannot be replayed', () => {
  const state = signOAuthState('user-456');
  assert.equal(verifyOAuthState(state), 'user-456');
  assert.equal(verifyOAuthState(state), null);
});

test('modified GitHub OAuth state is rejected', () => {
  const state = signOAuthState('user-789');
  const [body, signature] = state.split('.');
  const changed = (body[0] === 'A' ? 'B' : 'A') + body.slice(1);
  assert.equal(verifyOAuthState(changed + '.' + signature), null);
});
