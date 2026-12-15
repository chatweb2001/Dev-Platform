import type { FastifyReply, FastifyRequest } from 'fastify';

interface Bucket { count: number; resetAt: number }
const buckets = new Map<string, Bucket>();
let operations = 0;

export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new Error('Geçersiz rate limit ayarı');
  }

  operations++;
  if (operations % 128 === 0) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count++;
  const allowed = bucket.count <= limit;
  return {
    allowed,
    remaining: Math.max(0, limit - bucket.count),
    retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

export function rateLimit(scope: string, limit: number, windowMs: number, message: string) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const result = consumeRateLimit(`${scope}:${request.ip}`, limit, windowMs);
    reply.header('X-RateLimit-Limit', String(limit));
    reply.header('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      reply.header('Retry-After', String(result.retryAfterSeconds));
      reply.code(429).send({ error: 'RATE_LIMITED', message });
    }
  };
}
