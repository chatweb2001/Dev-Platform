import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-platform-mcp-tokens-'));
process.env.DATA_DIR = testDataDir;
process.env.SESSION_SECRET = 'integration-token-tests-only-secret-value-32-chars';

const {
  saveIntegrationToken,
  isIntegrationTokenActive,
  hasActiveIntegrationToken,
  revokeIntegrationToken,
} = await import('./integration-tokens.js');

after(() => fs.rmSync(testDataDir, { recursive: true, force: true }));

test('MCP token rotation replaces the active key and revocation persists', () => {
  const userId = 'token-test-user';
  const firstId = randomUUID();
  const secondId = randomUUID();
  const expiry = Math.floor(Date.now() / 1000) + 3600;

  saveIntegrationToken(userId, firstId, expiry);
  assert.equal(isIntegrationTokenActive(userId, firstId), true);
  assert.equal(hasActiveIntegrationToken(userId), true);

  saveIntegrationToken(userId, secondId, expiry);
  assert.equal(isIntegrationTokenActive(userId, firstId), false);
  assert.equal(isIntegrationTokenActive(userId, secondId), true);

  assert.equal(revokeIntegrationToken(userId), true);
  assert.equal(isIntegrationTokenActive(userId, secondId), false);
  assert.equal(hasActiveIntegrationToken(userId), false);
  assert.equal(revokeIntegrationToken(userId), false);
});

test('expired MCP tokens are treated as inactive and removed from storage', () => {
  const userId = 'expired-token-test-user';
  const tokenId = randomUUID();
  saveIntegrationToken(userId, tokenId, Math.floor(Date.now() / 1000) - 1);
  assert.equal(isIntegrationTokenActive(userId, tokenId), false);
  assert.equal(hasActiveIntegrationToken(userId), false);
});
