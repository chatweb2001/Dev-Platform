import test from 'node:test';
import assert from 'node:assert/strict';
import { signOAuthState, signToken, verifyOAuthState, verifyToken } from './auth.js';

test('signed tokens round-trip only for supported token kinds', () => {
  const integrationId = '33333333-3333-4333-8333-333333333333';
  for (const kind of ['session', 'extension', 'integration'] as const) {
    const token = kind === 'integration'
      ? signToken('user-123', kind, 60, { integrationId })
      : signToken('user-123', kind, 60);
    const verified = verifyToken(token);
    if (kind === 'extension') {
      assert.deepEqual(verified, {
        uid: 'user-123', kind, instanceId: 'legacy', instanceLabel: 'Eski Chrome bağlantısı',
      });
    } else if (kind === 'integration') {
      assert.deepEqual(verified, { uid: 'user-123', kind, integrationId });
    } else {
      assert.deepEqual(verified, { uid: 'user-123', kind });
    }
  }
  assert.throws(() => signToken('user-123', 'integration', 60));
  assert.throws(() => signToken('user-123', 'session', 60, {
    integrationId: '33333333-3333-4333-8333-333333333333',
  }));
});

test('Chrome extension tokens carry a signed, isolated account identity', () => {
  const token = signToken('user-123', 'extension', 60, {
    instanceId: '11111111-1111-4111-8111-111111111111',
    label: 'ChatGPT personal',
  });
  assert.deepEqual(verifyToken(token), {
    uid: 'user-123',
    kind: 'extension',
    instanceId: '11111111-1111-4111-8111-111111111111',
    instanceLabel: 'ChatGPT personal',
  });
  assert.throws(() => signToken('user-123', 'session', 60, {
    instanceId: '11111111-1111-4111-8111-111111111111', label: 'Not extension',
  }));
  assert.throws(() => signToken('user-123', 'extension', 60, {
    instanceId: 'bad-id', label: 'Bad account',
  }));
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
