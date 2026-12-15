import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeRateLimit } from './rate-limit.js';

test('rate limit allows the configured number of requests and resets the window', () => {
  const key = 'test-rate-limit-' + Math.random().toString(36).slice(2);
  assert.equal(consumeRateLimit(key, 2, 1000, 10000).allowed, true);
  assert.equal(consumeRateLimit(key, 2, 1000, 10001).allowed, true);
  const blocked = consumeRateLimit(key, 2, 1000, 10002);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSeconds, 1);
  assert.equal(consumeRateLimit(key, 2, 1000, 11000).allowed, true);
});

test('rate limiter rejects invalid configuration', () => {
  assert.throws(() => consumeRateLimit('invalid-limit-test', 0, 1000));
  assert.throws(() => consumeRateLimit('invalid-window-test', 2, 0));
});
