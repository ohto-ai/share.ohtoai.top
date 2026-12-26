import { sha256Base64Url } from './crypto';

export interface RateLimitResult {
  limited: boolean;
  retryAfter: number;
}

export async function hashClientIp(
  ip: string,
  secret: string | undefined,
): Promise<string> {
  return sha256Base64Url(`${secret ?? 'local-dev'}:${ip}`);
}

export async function consumeRateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const now = Date.now();
  const resetAt = now + windowMs;

  const row = await db
    .prepare(
      `INSERT INTO share_rate_limits (key, count, reset_at)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE
           WHEN rate_limits.reset_at <= ? THEN 1
           ELSE rate_limits.count + 1
         END,
         reset_at = CASE
           WHEN rate_limits.reset_at <= ? THEN excluded.reset_at
           ELSE rate_limits.reset_at
         END
       RETURNING count, reset_at`,
    )
    .bind(key, resetAt, now, now)
    .first<{ count: number; reset_at: number }>();

  if (!row) return { limited: false, retryAfter: 0 };

  return {
    limited: row.count > limit,
    retryAfter: Math.max(1, Math.ceil((row.reset_at - now) / 1000)),
  };
}

export async function clearRateLimit(
  db: D1Database,
  key: string,
): Promise<void> {
  await db.prepare('DELETE FROM share_rate_limits WHERE key = ?').bind(key).run();
}