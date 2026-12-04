import type { ThrottlerStorage } from '@nestjs/throttler';
import type { RateLimitService } from './rate-limit.service';

/** Makes @nestjs/throttler count requests in the database (see RateLimitService). */
export class DbThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly limits: RateLimitService) {}

  async increment(key: string, ttl: number, limit: number) {
    const { hits, resetInMs } = await this.limits.hit(`throttle:${key}`, ttl);
    const seconds = Math.ceil(resetInMs / 1000);
    const isBlocked = hits > limit;
    return {
      totalHits: hits,
      timeToExpire: seconds,
      isBlocked,
      timeToBlockExpire: isBlocked ? seconds : 0,
    };
  }
}
