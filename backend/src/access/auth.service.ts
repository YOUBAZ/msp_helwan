import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/database';
import { users } from '../db/schema';
import type { JwtPayload } from './auth.guard';
import type { CurrentUser } from './current-user';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { UsersService } from './users.service';

// Valid bcrypt hash of a random string: unknown emails take as long to reject
// as known ones, so attackers can't probe which emails have accounts.
const DUMMY_HASH =
  '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.2K9xV7Q2Cqk6v8XvGq2rjR8Q4wqS';

/**
 * Wrong passwords allowed per account before logins are paused, whatever
 * address they come from (the per-address limit alone doesn't stop guessing
 * spread over many addresses). A password-reset link still works meanwhile.
 */
export const MAX_FAILED_LOGINS = 10;
const FAILED_LOGIN_WINDOW_MS = 15 * 60_000;
export const failedLoginKey = (email: string) =>
  `login-fail:${email.trim().toLowerCase()}`;

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly limits: RateLimitService,
  ) {}

  async issueToken(user: { id: string; tokenVersion: number }) {
    const payload: JwtPayload = { sub: user.id, tv: user.tokenVersion };
    return { accessToken: await this.jwt.signAsync(payload) };
  }

  async login(email: string, password: string) {
    // Counted for unknown emails too, so the pause doesn't reveal accounts.
    const key = failedLoginKey(email);
    const failed = await this.limits.peek(key);
    if (failed.hits >= MAX_FAILED_LOGINS) {
      const minutes = Math.max(1, Math.ceil(failed.resetInMs / 60_000));
      throw new HttpException(
        `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or use "Forgot?" to reset your password.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const user = await this.users.findByEmail(email);
    const ok = await compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      await this.limits.hit(key, FAILED_LOGIN_WINDOW_MS);
      throw new UnauthorizedException('Invalid email or password.');
    }
    if (user.status !== 'active') {
      throw new UnauthorizedException('This account has been disabled.');
    }
    return this.startSession(user);
  }

  /** Record the login time, forget earlier wrong passwords, issue a token. */
  async startSession(user: {
    id: string;
    tokenVersion: number;
    email: string;
  }) {
    await this.limits.clear(failedLoginKey(user.email));
    await this.db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, user.id));
    return this.issueToken(user);
  }

  async changePassword(me: CurrentUser, current: string, next: string) {
    const user = await this.users.findById(me.id);
    if (!user || !(await compare(current, user.passwordHash))) {
      throw new BadRequestException('Your current password is incorrect.');
    }
    const [updated] = await this.db
      .update(users)
      .set({
        passwordHash: await hash(next, 10),
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, me.id))
      .returning();
    await this.users.dropResetLinks(me.id);
    // Other devices are logged out; this one gets a fresh token.
    return this.issueToken(updated);
  }
}
