import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Isolate identity migration tests from real developer accounts.
const dataDir = mkdtempSync(path.join(tmpdir(), 'dev-platform-google-auth-test-'));
process.env.DATA_DIR = dataDir;
const store = await import('./store.js');
const auth = await import('./auth.js');

after(() => {
  store.flushStore();
  rmSync(dataDir, { recursive: true, force: true });
});

test('Google sub is the stable account key and an existing Gmail account migrates safely', () => {
  const legacy = store.upsertUser('person@gmail.com', 'Old local profile');
  const googleUser = store.upsertGoogleUser('google-sub-10001', 'person@gmail.com', 'Google Person');

  assert.equal(googleUser.id, legacy.id);
  assert.equal(googleUser.googleSub, 'google-sub-10001');
  assert.equal(googleUser.name, 'Google Person');

  const nextLogin = store.upsertGoogleUser('google-sub-10001', 'person.new@gmail.com', 'Updated Name');
  assert.equal(nextLogin.id, legacy.id);
  assert.equal(nextLogin.email, 'person.new@gmail.com');
  assert.equal(nextLogin.name, 'Updated Name');
});

test('Google Workspace users migrate only when the verified hosted domain matches', () => {
  const legacy = store.upsertUser('developer@example.org', 'Existing workspace user');
  const googleUser = store.upsertGoogleUser(
    'workspace-sub-20002', 'developer@example.org', 'Workspace User', 'example.org',
  );

  assert.equal(googleUser.id, legacy.id);
  assert.equal(googleUser.googleSub, 'workspace-sub-20002');
});

test('different Google subjects are never merged just because their external email matches', () => {
  const first = store.upsertGoogleUser('external-sub-30003', 'person@example.net', 'First Google User');
  const second = store.upsertGoogleUser('external-sub-40004', 'person@example.net', 'Second Google User');

  assert.notEqual(first.id, second.id);
  assert.equal(first.googleSub, 'external-sub-30003');
  assert.equal(second.googleSub, 'external-sub-40004');
});

test('Google sign-in challenges are random, distinct, and not accepted without their issued nonce', async () => {
  const first = auth.createGoogleNonce();
  const second = auth.createGoogleNonce();

  assert.match(first, /^[A-Za-z0-9_-]{40,}$/);
  assert.notEqual(first, second);
  assert.equal(await auth.verifyGoogle('not-a-signed-google-id-token', 'not-issued'), null);
});


test('an existing custom-domain account can explicitly link a verified Google identity without changing its user id', () => {
  const legacy = store.upsertUser('developer@company.example', 'Developer');
  const linked = store.linkGoogleAccount(
    legacy.id, 'company-google-sub-50005', 'developer@company.example', 'Google Developer',
  );

  assert.equal(linked.id, legacy.id);
  assert.equal(linked.googleSub, 'company-google-sub-50005');
  assert.equal(linked.email, 'developer@company.example');
  assert.equal(linked.name, 'Google Developer');
});

test('a Google identity cannot be linked to two Dev Platform users', () => {
  const first = store.upsertUser('first@company.example', 'First user');
  const second = store.upsertUser('second@company.example', 'Second user');
  store.linkGoogleAccount(first.id, 'shared-google-sub-60006', 'first@gmail.com', 'First');

  assert.throws(
    () => store.linkGoogleAccount(second.id, 'shared-google-sub-60006', 'second@gmail.com', 'Second'),
    /başka bir Dev Platform hesabına bağlı/,
  );
});

test('a Dev Platform account cannot silently replace its already-linked Google identity', () => {
  const account = store.upsertUser('person@company.example', 'Person');
  store.linkGoogleAccount(account.id, 'first-google-sub-70007', 'person@gmail.com', 'Person');

  assert.throws(
    () => store.linkGoogleAccount(account.id, 'different-google-sub-80008', 'other@gmail.com', 'Other'),
    /zaten başka bir Google hesabı bağlı/,
  );
});
