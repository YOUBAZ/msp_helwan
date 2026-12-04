import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, lt, sql } from 'drizzle-orm';
import { DB, type Database, rows } from '../db/database';
import { rateLimits } from '../db/schema';

export type RateLimitResult = {
  /** Hits counted in the current window, this one included. */
  hits: number;
  /** Milliseconds until the window ends. */
  resetInMs: number;
};

/**
 * Counters kept in the database, so every server instance shares them: on
 * serverless hosting each instance has its own memory, and limits kept there
 * are trivially bypassed. One fixed window per key.
 */
@Injectable()
export class RateLimitService {
  private readonly log = new Logger('RateLimit');

  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Count one hit for `key` in a window of `ttlMs`. Never throws: if the
   * counter can't be read, the hit is allowed (and the error logged).
   */
  async hit(key: string, ttlMs: number): Promise<RateLimitResult> {
    const now = new Date();
    const expires = new Date(now.getTime() + ttlMs);
    try {
      // Expired rows are cleared now and then, so the table stays small even
      // on hosts without the daily cron.
      if (Math.random() < 0.01) await this.sweep(now);
      const res = await this.db.execute(sql`
        INSERT INTO rate_limits (key, hits, expires_at)
        VALUES (${key}, 1, ${expires.toISOString()}::timestamptz)
        ON CONFLICT (key) DO UPDATE SET
          hits = CASE WHEN rate_limits.expires_at <= ${now.toISOString()}::timestamptz
            THEN 1 ELSE rate_limits.hits + 1 END,
          expires_at = CASE WHEN rate_limits.expires_at <= ${now.toISOString()}::timestamptz
            THEN EXCLUDED.expires_at ELSE rate_limits.expires_at END
        RETURNING hits, expires_at`);
      const [row] = rows<{ hits: number; expires_at: Date | string }>(res);
      return {
        hits: Number(row.hits),
        resetInMs: Math.max(
          0,
          new Date(row.expires_at).getTime() - now.getTime(),
        ),
      };
    } catch (err) {
      this.log.error(`Could not count a hit: ${(err as Error).message}`);
      return { hits: 1, resetInMs: ttlMs };
    }
  }

  /** Hits in the current window without counting a new one. */
  async peek(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    try {
      const [row] = await this.db
        .select()
        .from(rateLimits)
        .where(eq(rateLimits.key, key));
      if (!row || row.expiresAt.getTime() <= now) {
        return { hits: 0, resetInMs: 0 };
      }
      return { hits: row.hits, resetInMs: row.expiresAt.getTime() - now };
    } catch (err) {
      this.log.error(`Could not read a counter: ${(err as Error).message}`);
      return { hits: 0, resetInMs: 0 };
    }
  }

  async clear(key: string) {
    try {
      await this.db.delete(rateLimits).where(eq(rateLimits.key, key));
    } catch (err) {
      this.log.error(`Could not clear a counter: ${(err as Error).message}`);
    }
  }

  /** Delete counters whose window is over. */
  async sweep(now = new Date()) {
    await this.db.delete(rateLimits).where(lt(rateLimits.expiresAt, now));
  }
}
