import { BadRequestException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { hashSync } from 'bcryptjs';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { type Mail, MailService } from '../src/mail/mail.service';
import { PublicEventsController } from '../src/events/events.controller';
import { PointsService } from '../src/points/points.service';
import { CaptchaService } from '../src/captcha/captcha.service';
import { AuthController } from '../src/access/auth.controller';
import { MAX_RESET_EMAILS_PER_HOUR } from '../src/access/tokens.service';
import { DbThrottlerStorage } from '../src/rate-limit/db-throttler.storage';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import { failedLoginKey, MAX_FAILED_LOGINS } from '../src/access/auth.service';
import { cairoDate, formatCairo } from '../src/events/timeline';
import { cairoLocalToUtc } from '../src/events/interviews/slots';
import { InterviewsService } from '../src/events/interviews/interviews.service';
import { RegistrationsService } from '../src/events/registrations.service';
import {
  eventRegistrations,
  interviewBookings,
  interviewHolds,
} from '../src/db/schema';
import { eq } from 'drizzle-orm';
import type { Database } from '../src/db/database';

type Role = {
  id: string;
  name: string;
  permissions: string[];
  isSystem: boolean;
};
type Me = {
  id: string;
  isPresident: boolean;
  permissions: string[];
  roles: Role[];
  profile: Record<string, unknown> & { complete: boolean };
};

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('MSP Tech Club API (e2e)', () => {
  let app: INestApplication<App>;
  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  const login = async (email: string, password: string) =>
    (
      (
        await http()
          .post('/api/auth/login')
          .send({ email, password })
          .expect(200)
      ).body as { accessToken: string }
    ).accessToken;
  const me = async (t: string) =>
    (await http().get('/api/auth/me').set(bearer(t)).expect(200)).body as Me;
  const roles = async (t: string) =>
    (await http().get('/api/roles').set(bearer(t)).expect(200)).body as Role[];
  const roleId = async (t: string, name: string) =>
    (await roles(t)).find((r) => r.name === name)!.id;
  /** Invite someone and accept the link; returns their token. */
  const inviteAndJoin = async (
    by: string,
    email: string,
    roleIds: string[],
    password = 'password123',
  ) => {
    const inv = await http()
      .post('/api/invites')
      .set(bearer(by))
      .send({ email, name: 'New Person', roleIds })
      .expect(201);
    const body = inv.body as { link: string; emailSent: boolean };
    expect(body.emailSent).toBe(true);
    const mail = lastMailTo(email)!;
    expect(mail.subject).toMatch(/invited/);
    expect(mail.text).toContain(body.link);
    const token = body.link.split('/').pop()!;
    const info = await http().get(`/api/auth/links/${token}`).expect(200);
    expect(info.body).toMatchObject({ type: 'invite', email });
    const joined = await http()
      .post(`/api/auth/links/${token}`)
      .send({ password })
      .expect(200);
    return (joined.body as { accessToken: string }).accessToken;
  };

  let president: string;
  const outbox: Mail[] = [];
  const failMailTo = new Set<string>();
  const fakeMail = {
    enabled: true,
    notifyTo: 'club@test.dev',
    send: (m: Mail) => {
      if (failMailTo.has(m.to)) return Promise.resolve(false);
      outbox.push(m);
      return Promise.resolve(true);
    },
  };
  const lastMailTo = (to: string) =>
    [...outbox].reverse().find((m) => m.to === to);

  beforeAll(async () => {
    process.env.DATA_DIR = 'memory://';
    if (!process.env.TEST_DATABASE_URL) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.JWT_SECRET = 'test-secret';
    process.env.FRONTEND_URL = 'https://site.test';
    process.env.BOARD_ACCOUNTS = `boss@test.dev:${hashSync('s3cret!!', 4)}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(fakeMail)
      .compile();
    const nest = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(nest);
    app = nest;
    await app.init();
    president = await login('Boss@test.dev', 's3cret!!');
  });

  afterAll(() => app.close());

  it('health', () => http().get('/api/health').expect(200, { status: 'ok' }));

  it('sends security headers, and never lets signed-in answers be cached', async () => {
    const open = await http().get('/api/health').expect(200);
    expect(open.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'cross-origin-resource-policy': 'cross-origin',
    });
    expect(open.headers['x-powered-by']).toBeUndefined();
    expect(open.headers['cache-control']).toBeUndefined();
    const mine = await http()
      .get('/api/auth/me')
      .set(bearer(president))
      .expect(200);
    expect(mine.headers['cache-control']).toBe('no-store');
    // Errors carry the headers too.
    const denied = await http().get('/api/admin/messages').expect(401);
    expect(denied.headers['x-frame-options']).toBe('DENY');
  });

  describe('public forms', () => {
    it('validates and saves contact messages', async () => {
      await http()
        .post('/api/contact')
        .send({ name: 'A', email: 'nope', message: 'hi' })
        .expect(400);
      await http()
        .post('/api/contact')
        .send({
          name: 'Mona Ali',
          email: 'mona@example.com',
          message: 'How do I join?',
        })
        .expect(201);
    });

    it('emails the club about new messages, safely escaped, with reply-to', async () => {
      await http()
        .post('/api/contact')
        .send({
          name: 'Eve <script>',
          email: 'eve@example.com',
          message: 'Hello <b>club</b>',
        })
        .expect(201);
      const m = lastMailTo('club@test.dev')!;
      expect(m.replyTo).toEqual({
        name: 'Eve  script',
        address: 'eve@example.com',
      });
      expect(m.html).not.toContain('<script>');
      expect(m.html).toContain('&#60;b&#62;club');
      expect(m.text).toContain('Hello <b>club</b>');
    });

    it('asks the human check before the public forms act', async () => {
      const check = jest
        .spyOn(app.get(CaptchaService), 'assert')
        .mockRejectedValue(new BadRequestException('not human'));
      const before = outbox.length;
      await http()
        .post('/api/contact')
        .send({
          name: 'Robot',
          email: 'robot@example.com',
          message: 'Buy now!!',
          captchaToken: 'tok',
        })
        .expect(400);
      await http()
        .post('/api/newsletter')
        .send({ email: 'robot@example.com', captchaToken: 'tok' })
        .expect(400);
      await http()
        .post('/api/auth/forgot-password')
        .send({ email: 'boss@test.dev', captchaToken: 'tok' })
        .expect(400);
      expect(check).toHaveBeenCalledTimes(3);
      expect(check).toHaveBeenCalledWith('tok');
      expect(outbox.length).toBe(before);
      check.mockRestore();
      const inbox = await http()
        .get('/api/admin/messages')
        .set(bearer(president))
        .expect(200);
      expect(JSON.stringify(inbox.body)).not.toContain('Buy now!!');
    });

    it('dedupes newsletter sign-ups', async () => {
      const a = await http()
        .post('/api/newsletter')
        .send({ email: 'X@Example.com' });
      expect((a.body as { message: string }).message).toMatch(/Thanks/);
      const b = await http()
        .post('/api/newsletter')
        .send({ email: 'x@example.com' });
      // Saved once, and the reply doesn't say it was already there.
      expect((b.body as { message: string }).message).toBe(
        (a.body as { message: string }).message,
      );
      const list = await http()
        .get('/api/admin/subscribers')
        .set(bearer(president))
        .expect(200);
      expect(
        (list.body as { email: string }[]).filter(
          (s) => s.email === 'x@example.com',
        ),
      ).toHaveLength(1);
    });
  });

  describe('bootstrap', () => {
    it('creates the default roles and a President from BOARD_ACCOUNTS', async () => {
      const r = await roles(president);
      expect(r.map((x) => x.name)).toEqual([
        'President',
        'High Board',
        'Board',
        'Member',
      ]);
      const m = await me(president);
      expect(m.isPresident).toBe(true);
      expect(m.permissions).toContain('roles.manage');
    });

    it('rejects bad logins and anonymous admin access', async () => {
      await http()
        .post('/api/auth/login')
        .send({ email: 'boss@test.dev', password: 'wrong' })
        .expect(401);
      await http().get('/api/admin/messages').expect(401);
    });
  });

  describe('rate limits', () => {
    it('counts hits per key in the database and starts over when the window ends', async () => {
      const limits = app.get(RateLimitService);
      expect((await limits.hit('t:a', 60_000)).hits).toBe(1);
      const second = await limits.hit('t:a', 60_000);
      expect(second.hits).toBe(2);
      expect(second.resetInMs).toBeGreaterThan(50_000);
      expect((await limits.hit('t:b', 60_000)).hits).toBe(1);
      expect((await limits.peek('t:a')).hits).toBe(2);
      // A window that is already over starts again at 1.
      await limits.hit('t:short', 1);
      await new Promise((r) => setTimeout(r, 20));
      expect((await limits.peek('t:short')).hits).toBe(0);
      expect((await limits.hit('t:short', 60_000)).hits).toBe(1);
      await limits.sweep();
      await limits.clear('t:a');
      expect((await limits.peek('t:a')).hits).toBe(0);
    });

    it('the request throttler shares those counters', async () => {
      const storage = new DbThrottlerStorage(app.get(RateLimitService));
      const first = await storage.increment('k', 60_000, 2);
      expect(first).toMatchObject({ totalHits: 1, isBlocked: false });
      await storage.increment('k', 60_000, 2);
      const third = await storage.increment('k', 60_000, 2);
      expect(third.isBlocked).toBe(true);
      expect(third.timeToBlockExpire).toBeGreaterThan(0);
    });

    it('pauses logins for an account after too many wrong passwords', async () => {
      const t = await inviteAndJoin(president, 'locked@test.dev', []);
      expect(t).toBeTruthy();
      const attempt = (password: string) =>
        http()
          .post('/api/auth/login')
          .send({ email: 'Locked@test.dev', password });
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
        await attempt('wrong-password').expect(401);
      }
      // Even the right password is refused while paused.
      const paused = await attempt('password123').expect(429);
      expect((paused.body as { message: string }).message).toMatch(
        /Too many wrong passwords/,
      );
      // Unknown emails are paused the same way (no account discovery).
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
        await http()
          .post('/api/auth/login')
          .send({ email: 'nobody@test.dev', password: 'x' })
          .expect(401);
      }
      await http()
        .post('/api/auth/login')
        .send({ email: 'nobody@test.dev', password: 'x' })
        .expect(429);
      // Other accounts are unaffected, and the pause can be lifted.
      await login('boss@test.dev', 's3cret!!');
      await app.get(RateLimitService).clear(failedLoginKey('locked@test.dev'));
      await attempt('password123').expect(200);
    });

    it('a successful login forgets earlier wrong passwords', async () => {
      await inviteAndJoin(president, 'forgetful@test.dev', []);
      const attempt = (password: string) =>
        http()
          .post('/api/auth/login')
          .send({ email: 'forgetful@test.dev', password });
      for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) {
        await attempt('wrong-password').expect(401);
      }
      await attempt('password123').expect(200);
      await attempt('wrong-password').expect(401);
      await attempt('password123').expect(200);
    });
  });

  describe('invitations and permissions', () => {
    let board: string;

    it('invites a Board member who gets exactly the Board permissions', async () => {
      board = await inviteAndJoin(president, 'board@test.dev', [
        await roleId(president, 'Board'),
      ]);
      const m = await me(board);
      expect(m.permissions).toEqual([
        'members.view',
        'messages.view',
        'subscribers.view',
      ]);
      // Can read messages but not delete them, and can't invite.
      const msgs = await http()
        .get('/api/admin/messages')
        .set(bearer(board))
        .expect(200);
      const id = (msgs.body as { id: string }[])[0].id;
      await http()
        .delete(`/api/admin/messages/${id}`)
        .set(bearer(board))
        .expect(403);
      await http()
        .post('/api/invites')
        .set(bearer(board))
        .send({ email: 'x@test.dev', name: 'X Y', roleIds: [] })
        .expect(403);
    });

    it('does not allow inviting an existing account or reusing a link', async () => {
      await http()
        .post('/api/invites')
        .set(bearer(president))
        .send({ email: 'board@test.dev', name: 'Dup', roleIds: [] })
        .expect(409);
      await http().get('/api/auth/links/not-a-real-token').expect(404);
    });

    it('lets the President create a role with checkboxes and assign people', async () => {
      const created = await http()
        .post('/api/roles')
        .set(bearer(president))
        .send({
          name: 'Recruiter',
          description: 'Invites new members',
          permissions: ['members.view', 'members.invite'],
        })
        .expect(201);
      const id = (created.body as Role).id;
      const boardId = (await me(board)).id;
      await http()
        .put(`/api/roles/${id}/members`)
        .set(bearer(president))
        .send({ userIds: [boardId] })
        .expect(204);
      // Takes effect immediately, same login.
      expect((await me(board)).permissions).toContain('members.invite');
      await http()
        .post('/api/roles')
        .set(bearer(president))
        .send({ name: 'Recruiter', permissions: [] })
        .expect(409);
      await http()
        .post('/api/roles')
        .set(bearer(president))
        .send({ name: 'Bad', permissions: ['launch.rockets'] })
        .expect(400);
    });

    it('blocks handing out more power than you have', async () => {
      // board now has members.invite, but not High Board's permissions.
      await http()
        .post('/api/invites')
        .set(bearer(board))
        .send({
          email: 'hb@test.dev',
          name: 'Hb Person',
          roleIds: [await roleId(board, 'High Board')],
        })
        .expect(403);
      await http()
        .post('/api/invites')
        .set(bearer(board))
        .send({
          email: 'pres2@test.dev',
          name: 'P Two',
          roleIds: [await roleId(board, 'President')],
        })
        .expect(403);
      // A plain Member invite is fine.
      await inviteAndJoin(board, 'member@test.dev', [
        await roleId(board, 'Member'),
      ]);
    });

    it('protects the President role and the last President', async () => {
      const presId = await roleId(president, 'President');
      const myId = (await me(president)).id;
      await http()
        .patch(`/api/roles/${presId}`)
        .set(bearer(president))
        .send({ name: 'King' })
        .expect(403);
      await http()
        .delete(`/api/roles/${presId}`)
        .set(bearer(president))
        .expect(403);
      await http()
        .put(`/api/members/${myId}/roles`)
        .set(bearer(president))
        .send({ roleIds: [] })
        .expect(400);
      await http()
        .put(`/api/roles/${presId}/members`)
        .set(bearer(president))
        .send({ userIds: [] })
        .expect(400);
      await http()
        .patch(`/api/members/${myId}/status`)
        .set(bearer(president))
        .send({ status: 'disabled' })
        .expect(400);
    });

    it('resets passwords via a link and logs out old sessions', async () => {
      const boardId = (await me(board)).id;
      const res = await http()
        .post(`/api/members/${boardId}/reset-link`)
        .set(bearer(president))
        .expect(201);
      // The link goes to the member's inbox, not to whoever asked for it.
      expect(res.body).toMatchObject({ emailSent: true });
      expect(JSON.stringify(res.body)).not.toMatch(/set-password/);
      const link = /https:\/\/site\.test\/set-password\/\S+/.exec(
        lastMailTo('board@test.dev')!.text,
      )![0];
      const token = link.split('/').pop()!;
      await http()
        .post(`/api/auth/links/${token}`)
        .send({ password: 'brand-new-pass' })
        .expect(200);
      await http().get('/api/auth/me').set(bearer(board)).expect(401); // old session gone
      await http()
        .post(`/api/auth/links/${token}`)
        .send({ password: 'again12345' })
        .expect(404);
      board = await login('board@test.dev', 'brand-new-pass');
    });

    it('shows the reset link to the requester only when the email fails', async () => {
      const boardId = (await me(board)).id;
      failMailTo.add('board@test.dev');
      try {
        const res = await http()
          .post(`/api/members/${boardId}/reset-link`)
          .set(bearer(president))
          .expect(201);
        const body = res.body as { link?: string; emailSent: boolean };
        expect(body.emailSent).toBe(false);
        expect(body.link).toMatch(/^https:\/\/site\.test\/set-password\//);
      } finally {
        failMailTo.delete('board@test.dev');
      }
    });

    it('validates and saves the profile', async () => {
      const base = {
        name: 'Board Person',
        phone: '+20 100 123 4567',
        birthday: '2003-05-14',
        gender: 'female',
      };
      const bad = async (patch: object, msg: RegExp) => {
        const r = await http()
          .patch('/api/auth/me')
          .set(bearer(board))
          .send({ ...base, ...patch })
          .expect(400);
        expect(JSON.stringify(r.body)).toMatch(msg);
      };
      expect((await me(board)).profile.complete).toBe(false);
      await bad({ phone: 'call me' }, /phone/);
      await bad({ birthday: '2003-02-30' }, /birthday/);
      await bad({ birthday: '2030-01-01' }, /birthday/);
      await bad({ gender: 'robot' }, /gender/);
      await bad({ linkedinUrl: 'https://example.com/me' }, /LinkedIn link/);
      await bad({ facebookUrl: 'twitter.com/x' }, /Facebook link/);
      const ok = await http()
        .patch('/api/auth/me')
        .set(bearer(board))
        .send({
          ...base,
          linkedinUrl: 'linkedin.com/in/board-person',
          facebookUrl: '',
          portfolioUrl: 'board.dev',
        })
        .expect(200);
      const profile = (ok.body as Me).profile;
      expect(profile).toMatchObject({
        phone: '+20 100 123 4567',
        birthday: '2003-05-14',
        gender: 'female',
        linkedinUrl: 'https://linkedin.com/in/board-person',
        facebookUrl: null,
        portfolioUrl: 'https://board.dev/',
        avatarUrl: null,
        complete: true,
      });
    });

    it('uploads, serves and removes a profile photo', async () => {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      );
      await http()
        .post('/api/auth/me/avatar')
        .set(bearer(board))
        .attach('file', Buffer.from('not really an image'), 'evil.png')
        .expect(400);
      const up = await http()
        .post('/api/auth/me/avatar')
        .set(bearer(board))
        .attach('file', png, 'me.png')
        .expect(201);
      const url = (up.body as { avatarUrl: string }).avatarUrl;
      expect(url).toMatch(/^\/users\/[0-9a-f-]+\/avatar\?v=1$/);
      const img = await http().get(`/api${url}`).expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(Buffer.compare(img.body as Buffer, png)).toBe(0);
      // Visible to people who can view members
      const list = await http()
        .get('/api/members')
        .set(bearer(president))
        .expect(200);
      const mine = (
        list.body as { email: string; profile: { avatarUrl: string } }[]
      ).find((m) => m.email === 'board@test.dev');
      expect(mine?.profile.avatarUrl).toBe(url);
      await http().delete('/api/auth/me/avatar').set(bearer(board)).expect(204);
      await http().get(`/api${url}`).expect(404);
    });

    it('lets members change their own password', async () => {
      await http()
        .post('/api/auth/me/password')
        .set(bearer(board))
        .send({ currentPassword: 'wrong', newPassword: 'whatever123' })
        .expect(400);
      const r = await http()
        .post('/api/auth/me/password')
        .set(bearer(board))
        .send({
          currentPassword: 'brand-new-pass',
          newPassword: 'third-pass-123',
        })
        .expect(200);
      board = (r.body as { accessToken: string }).accessToken;
      expect((await me(board)).id).toBeDefined();
    });

    it('cancels unused reset links when the password changes or the account is disabled', async () => {
      const boardId = (await me(board)).id;
      const newLink = async () => {
        await http()
          .post(`/api/members/${boardId}/reset-link`)
          .set(bearer(president))
          .expect(201);
        return /set-password\/(\S+)/.exec(
          lastMailTo('board@test.dev')!.text,
        )![1];
      };
      const use = (token: string) =>
        http()
          .post(`/api/auth/links/${token}`)
          .send({ password: 'from-an-old-link' });
      const setStatus = (status: string) =>
        http()
          .patch(`/api/members/${boardId}/status`)
          .set(bearer(president))
          .send({ status });

      // 1. Changing the password cancels a link that was still waiting.
      const beforeChange = await newLink();
      await http().get(`/api/auth/links/${beforeChange}`).expect(200);
      const r = await http()
        .post('/api/auth/me/password')
        .set(bearer(board))
        .send({
          currentPassword: 'third-pass-123',
          newPassword: 'fourth-pass-123',
        })
        .expect(200);
      board = (r.body as { accessToken: string }).accessToken;
      await use(beforeChange).expect(404);

      // 2. Disabling the account cancels it too, also after re-enabling.
      const beforeDisable = await newLink();
      const status = (await setStatus('disabled')).status;
      expect(status).toBeLessThan(300);
      await use(beforeDisable).expect(404);
      await http()
        .post(`/api/members/${boardId}/reset-link`)
        .set(bearer(president))
        .expect(400); // no reset for a disabled account
      await setStatus('active');
      await use(beforeDisable).expect(404);
      board = await login('board@test.dev', 'fourth-pass-123');
      await http()
        .post('/api/auth/me/password')
        .set(bearer(board))
        .send({
          currentPassword: 'fourth-pass-123',
          newPassword: 'third-pass-123',
        })
        .expect(200)
        .then((res) => {
          board = (res.body as { accessToken: string }).accessToken;
        });
    });

    it('sends forgot-password emails without revealing who has an account', async () => {
      const ask = (email: string) =>
        http().post('/api/auth/forgot-password').send({ email }).expect(200);
      const before = outbox.length;
      const a = await ask('nobody@test.dev');
      expect(outbox.length).toBe(before); // no mail for unknown emails...
      const b = await ask('Board@test.dev');
      expect((b.body as { message: string }).message).toBe(
        (a.body as { message: string }).message, // ...but the same reply
      );
      const mail = lastMailTo('board@test.dev')!;
      expect(mail.subject).toMatch(/Reset/);
      const link = /https:\/\/site\.test\/set-password\/\S+/.exec(
        mail.text,
      )![0];
      await http()
        .post(`/api/auth/links/${link.split('/').pop()}`)
        .send({ password: 'forgot-flow-pass' })
        .expect(200);
      board = await login('board@test.dev', 'forgot-flow-pass');
    });

    it('takes as long to answer for unknown emails as for real accounts', async () => {
      const controller = app.get(AuthController);
      controller.forgotReplyMs = 300;
      const timed = async (email: string) => {
        const started = Date.now();
        await http()
          .post('/api/auth/forgot-password')
          .send({ email })
          .expect(200);
        return Date.now() - started;
      };
      try {
        expect(await timed('nobody-at-all@test.dev')).toBeGreaterThanOrEqual(
          295,
        );
        expect(await timed('boss@test.dev')).toBeGreaterThanOrEqual(295);
      } finally {
        controller.forgotReplyMs = 0;
      }
    });

    it('limits reset emails per inbox, with the same reply', async () => {
      const ask = () =>
        http()
          .post('/api/auth/forgot-password')
          .send({ email: 'board@test.dev' })
          .expect(200);
      const sent = () =>
        outbox.filter(
          (m) => m.to === 'board@test.dev' && /Reset/.test(m.subject),
        ).length;
      const before = sent(); // one was asked for in the test above
      const replies: string[] = [];
      for (let i = 0; i < MAX_RESET_EMAILS_PER_HOUR + 2; i++) {
        replies.push(((await ask()).body as { message: string }).message);
      }
      expect(sent()).toBe(before + MAX_RESET_EMAILS_PER_HOUR - 1);
      expect(new Set(replies).size).toBe(1);
    });

    it('disables accounts immediately', async () => {
      const boardId = (await me(board)).id;
      await http()
        .patch(`/api/members/${boardId}/status`)
        .set(bearer(president))
        .send({ status: 'disabled' })
        .expect(204);
      await http().get('/api/auth/me').set(bearer(board)).expect(401);
      await http()
        .post('/api/auth/login')
        .send({ email: 'board@test.dev', password: 'forgot-flow-pass' })
        .expect(401);
    });

    it('lists members and pending invites', async () => {
      await http()
        .post('/api/invites')
        .set(bearer(president))
        .send({
          email: 'pending@test.dev',
          name: 'Pending Person',
          roleIds: [],
        })
        .expect(201);
      const members = await http()
        .get('/api/members')
        .set(bearer(president))
        .expect(200);
      expect((members.body as { email: string }[]).map((m) => m.email)).toEqual(
        expect.arrayContaining([
          'boss@test.dev',
          'board@test.dev',
          'member@test.dev',
        ]),
      );
      const invites = await http()
        .get('/api/invites')
        .set(bearer(president))
        .expect(200);
      expect((invites.body as { email: string }[]).map((i) => i.email)).toEqual(
        ['pending@test.dev'],
      );
    });
  });

  describe('team hierarchy (seasons)', () => {
    type Pos = {
      id: string;
      parentId: string | null;
      title: string;
      members: {
        id: string;
        name: string;
        userId: string | null;
        imageUrl: string | null;
      }[];
    };
    type Tree = {
      season: { id: string; number: number; status: string };
      positions: Pos[];
    };
    const admin = (path: string) => `/api/admin${path}`;

    it('ships Season 26 as a read-only archive matching the original page', async () => {
      const list = await http().get('/api/seasons').expect(200);
      const body = list.body as {
        seasons: { number: number; status: string }[];
        defaultNumber: number;
      };
      expect(body.seasons).toEqual([
        expect.objectContaining({ number: 26, status: 'archived' }),
      ]);
      expect(body.defaultNumber).toBe(26);
      const t = (await http().get('/api/seasons/26/hierarchy').expect(200))
        .body as Tree;
      expect(t.positions.map((p) => p.title).sort()).toEqual([
        'General Vice President',
        'Non-Technical Director',
        'President',
        'Technical Director',
        'Vice President Non-Technical',
        'Vice President Technical',
      ]);
      const gvp = t.positions.find(
        (p) => p.title === 'General Vice President',
      )!;
      expect(gvp.members.map((m) => m.name)).toEqual([
        'Ahmed Essam',
        'Seif Eldeen',
      ]);
      expect(t.positions[0].members[0]).toMatchObject({
        name: 'Youssif Saad',
        imageUrl: '/images/team/youssef.jpeg',
        userId: null,
      });
      // archived seasons can't be edited
      await http()
        .post(admin(`/seasons/${t.season.id}/positions`))
        .set(bearer(president))
        .send({ title: 'Extra' })
        .expect(400);
    });

    it('lets only people with the permission build hierarchies', async () => {
      const m = await login('member@test.dev', 'password123');
      await http().get(admin('/seasons')).set(bearer(m)).expect(403);
      await http()
        .post(admin('/seasons'))
        .set(bearer(m))
        .send({ number: 99 })
        .expect(403);
    });

    it('builds Season 27 as a hidden draft, only with real accounts, then publishes it', async () => {
      const s26 = (await http().get('/api/seasons/26/hierarchy')).body as Tree;
      const created = await http()
        .post(admin('/seasons'))
        .set(bearer(president))
        .send({ number: 27, copyFromSeasonId: s26.season.id })
        .expect(201);
      const s27 = created.body as { id: string; status: string };
      expect(s27.status).toBe('draft');
      await http()
        .post(admin('/seasons'))
        .set(bearer(president))
        .send({ number: 27 })
        .expect(409);

      // structure copied, people not
      let t = (
        await http()
          .get(admin(`/seasons/${s27.id}/hierarchy`))
          .set(bearer(president))
          .expect(200)
      ).body as Tree;
      expect(t.positions).toHaveLength(6);
      expect(t.positions.every((p) => p.members.length === 0)).toBe(true);
      // drafts are not public
      await http().get('/api/seasons/27/hierarchy').expect(404);

      const top = t.positions.find((p) => !p.parentId)!;
      const meId = (await me(president)).id;
      const people = (
        await http()
          .get(admin('/seasons/people'))
          .set(bearer(president))
          .expect(200)
      ).body as {
        id: string;
        name: string;
        avatarUrl: string | null;
        linkedinUrl: string | null;
      }[];
      const mine = people.find((x) => x.id === meId)!;
      expect(typeof mine.name).toBe('string');
      expect(mine.avatarUrl).toBeNull();
      expect(mine.linkedinUrl).toBeNull();
      const allMembers = (
        await http().get('/api/members').set(bearer(president))
      ).body as {
        id: string;
        status: string;
      }[];
      const disabledIds = allMembers
        .filter((x) => x.status === 'disabled')
        .map((x) => x.id);
      expect(disabledIds.length).toBeGreaterThan(0);
      // disabled accounts are never offered in the picker
      expect(people.some((x) => disabledIds.includes(x.id))).toBe(false);
      // constraint: only real, active accounts
      await http()
        .post(admin(`/positions/${top.id}/members`))
        .set(bearer(president))
        .send({ userId: '11111111-1111-4111-8111-111111111111' })
        .expect(400);
      const disabled = (
        (await http().get('/api/members').set(bearer(president))).body as {
          id: string;
          status: string;
        }[]
      ).find((x) => x.status === 'disabled')!;
      await http()
        .post(admin(`/positions/${top.id}/members`))
        .set(bearer(president))
        .send({ userId: disabled.id })
        .expect(400);
      await http()
        .post(admin(`/positions/${top.id}/members`))
        .set(bearer(president))
        .send({ userId: meId })
        .expect(204);
      await http()
        .post(admin(`/positions/${top.id}/members`))
        .set(bearer(president))
        .send({ userId: meId })
        .expect(409);

      // add a new sub-position, rename, reorder, delete a branch
      const extra = (
        await http()
          .post(admin(`/seasons/${s27.id}/positions`))
          .set(bearer(president))
          .send({ title: 'Head of Media', parentId: top.id })
          .expect(201)
      ).body as { id: string };
      await http()
        .patch(admin(`/positions/${extra.id}`))
        .set(bearer(president))
        .send({ title: 'Media Head' })
        .expect(204);
      await http()
        .post(admin(`/positions/${extra.id}/move`))
        .set(bearer(president))
        .send({ direction: 'up' })
        .expect(204);
      t = (
        await http()
          .get(admin(`/seasons/${s27.id}/hierarchy`))
          .set(bearer(president))
      ).body as Tree;
      const kids = t.positions
        .filter((p) => p.parentId === top.id)
        .map((p) => p.title);
      expect(kids).toEqual(['Media Head', 'General Vice President']);
      const gvp = t.positions.find(
        (p) => p.title === 'General Vice President',
      )!;
      await http()
        .delete(admin(`/positions/${gvp.id}`))
        .set(bearer(president))
        .expect(204);
      t = (
        await http()
          .get(admin(`/seasons/${s27.id}/hierarchy`))
          .set(bearer(president))
      ).body as Tree;
      expect(t.positions.map((p) => p.title).sort()).toEqual([
        'Media Head',
        'President',
      ]);

      // not on a published season yet -> no public profile
      await http().get(`/api/people/${meId}`).expect(404);

      // publish: 27 becomes the default, 26 stays as history
      await http()
        .post(admin(`/seasons/${s27.id}/publish`))
        .set(bearer(president))
        .expect(204);
      const list = (await http().get('/api/seasons')).body as {
        seasons: { number: number; status: string }[];
        defaultNumber: number;
      };
      expect(list.defaultNumber).toBe(27);
      expect(list.seasons.map((x) => `${x.number}:${x.status}`)).toEqual([
        '27:current',
        '26:archived',
      ]);
      const pub = (await http().get('/api/seasons/27/hierarchy').expect(200))
        .body as Tree;
      expect(pub.positions.find((p) => !p.parentId)!.members[0]).toMatchObject({
        userId: meId,
        imageUrl: null,
      });
      await http()
        .delete(admin(`/seasons/${s27.id}`))
        .set(bearer(president))
        .expect(400);
    });
  });

  describe('media', () => {
    type Photo = { full: string; small: string; origin: 'site' | 'api' };
    type Item = {
      id: string;
      kind: 'photo' | 'video';
      photo?: Photo;
      video?: {
        provider: string;
        embedUrl: string;
        thumbnailUrl: string | null;
      };
    };
    type Album = {
      id: string;
      title: string;
      category: string;
      eventDate: string | null;
      published: boolean;
      items: Item[];
    };
    const publicAlbums = async () =>
      (await http().get('/api/media/albums').expect(200)).body as Album[];

    it('keeps the 4 original albums but no photos pointing at deleted files', async () => {
      // The original photos were imported into production and their files
      // deleted; a fresh database keeps the albums (empty, so not public).
      const admin = (
        await http()
          .get('/api/admin/media/albums')
          .set(bearer(president))
          .expect(200)
      ).body as Album[];
      expect(admin.map((a) => a.title)).toEqual([
        'Orientation Day 2025',
        'AI Catalyst 2025',
        'Problem Solving Competition 2025',
        'Best Heads & Members 2025',
      ]);
      expect(admin.every((a) => a.items.length === 0)).toBe(true);
      expect(await publicAlbums()).toEqual([]);
    });

    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const A = (path: string) => `/api/admin/media${path}`;
    const newAlbum = async (title: string, category = 'Hackathon') =>
      (
        await http()
          .post(A('/albums'))
          .set(bearer(president))
          .send({ title, category })
          .expect(201)
      ).body as Album;
    const uploadPhoto = (albumId: string, file = PNG) =>
      http()
        .post(A(`/albums/${albumId}/photos`))
        .set(bearer(president))
        .attach('full', file, 'full.png')
        .attach('small', file, 'small.png');
    const adminAlbum = async (id: string) =>
      (
        (await http().get(A('/albums')).set(bearer(president)).expect(200))
          .body as Album[]
      ).find((a) => a.id === id)!;

    it('requires media.manage', async () => {
      const m = await login('member@test.dev', 'password123');
      await http().get(A('/albums')).set(bearer(m)).expect(403);
      await http()
        .post(A('/albums'))
        .set(bearer(m))
        .send({ title: 'X album', category: 'Event' })
        .expect(403);
    });

    it('creates a hidden album at the top and publishes it', async () => {
      const album = await newAlbum('Hackathon 2026');
      expect(album.published).toBe(false);
      expect((await publicAlbums()).some((a) => a.id === album.id)).toBe(false);
      const item = (await uploadPhoto(album.id).expect(201)).body as Item;
      expect(item.kind).toBe('photo');
      await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({ published: true })
        .expect(200);
      const first = (await publicAlbums())[0];
      expect(first.id).toBe(album.id);
      expect(first.items[0].photo?.origin).toBe('api');
      expect(first.items[0].photo?.full).toBe(`/media/photos/${item.id}/full`);
    });

    it('hides photos of hidden albums', async () => {
      const album = await newAlbum('Secret album');
      const item = (await uploadPhoto(album.id).expect(201)).body as Item;
      await http().get(`/api/media/photos/${item.id}/full`).expect(404);
      const tokenUrl = (await adminAlbum(album.id)).items[0].photo!.full;
      expect(tokenUrl).toMatch(/\?t=/);
      const viaToken = await http().get(`/api${tokenUrl}`).expect(200);
      expect(viaToken.headers['content-type']).toBe('image/png');
      expect(viaToken.headers['cache-control']).toContain('private');
      await http()
        .get(`/api/media/photos/${item.id}/full?t=forged`)
        .expect(404);
      await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({ published: true })
        .expect(200);
      const pub = await http()
        .get(`/api/media/photos/${item.id}/small`)
        .expect(200);
      expect(pub.headers['cache-control']).toContain('max-age=3600');
      expect(Buffer.compare(pub.body as Buffer, PNG)).toBe(0);
    });

    it('only accepts tokens made for photos', async () => {
      const album = await newAlbum('Audience album');
      const item = (await uploadPhoto(album.id).expect(201)).body as Item;
      // Same secret, right item, but not marked as a photo token.
      const generic = await new JwtService({ secret: 'test-secret' }).signAsync(
        {
          media: item.id,
        },
      );
      await http()
        .get(`/api/media/photos/${item.id}/full?t=${generic}`)
        .expect(404);
      const real = (await adminAlbum(album.id)).items[0].photo!.full;
      await http().get(`/api${real}`).expect(200);
    });

    it('rejects non-images and oversized files', async () => {
      const album = await newAlbum('Validation album');
      await uploadPhoto(album.id, Buffer.from('not an image at all')).expect(
        400,
      );
      const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 1)]);
      const r = await uploadPhoto(album.id, big);
      expect([400, 413]).toContain(r.status);
      await http()
        .post(A(`/albums/${album.id}/photos`))
        .set(bearer(president))
        .attach('full', PNG, 'full.png')
        .expect(400); // small version missing
    });

    it('adds video links', async () => {
      const album = await newAlbum('Video album');
      const v = (
        await http()
          .post(A(`/albums/${album.id}/videos`))
          .set(bearer(president))
          .send({ url: 'https://youtu.be/dQw4w9WgXcQ' })
          .expect(201)
      ).body as Item;
      expect(v.video).toMatchObject({
        provider: 'youtube',
        embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      });
      await http()
        .post(A(`/albums/${album.id}/videos`))
        .set(bearer(president))
        .send({ url: 'https://vimeo.com/1' })
        .expect(400);
    });

    it('reorders and deletes', async () => {
      const before = (await publicAlbums()).map((a) => a.title);
      const second = (await publicAlbums())[1];
      await http()
        .post(A(`/albums/${second.id}/move`))
        .set(bearer(president))
        .send({ direction: 'up' })
        .expect(204);
      const after = (await publicAlbums()).map((a) => a.title);
      expect(after.slice(0, 2)).toEqual([before[1], before[0]]);

      const album = await newAlbum('Order album');
      const p1 = (await uploadPhoto(album.id).expect(201)).body as Item;
      const p2 = (await uploadPhoto(album.id).expect(201)).body as Item;
      await http()
        .post(A(`/items/${p2.id}/move`))
        .set(bearer(president))
        .send({ direction: 'up' })
        .expect(204);
      expect((await adminAlbum(album.id)).items.map((i) => i.id)).toEqual([
        p2.id,
        p1.id,
      ]);
      await http()
        .delete(A(`/items/${p1.id}`))
        .set(bearer(president))
        .expect(204);
      expect((await adminAlbum(album.id)).items.map((i) => i.id)).toEqual([
        p2.id,
      ]);
      await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({ published: true })
        .expect(200);
      await http()
        .delete(A(`/albums/${album.id}`))
        .set(bearer(president))
        .expect(204);
      await http().get(`/api/media/photos/${p2.id}/full`).expect(404);
      expect(await adminAlbum(album.id)).toBeUndefined();
    });

    it('hides emptied albums publicly', async () => {
      const album = await newAlbum('Soon empty');
      const item = (await uploadPhoto(album.id).expect(201)).body as Item;
      await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({ published: true })
        .expect(200);
      expect((await publicAlbums()).some((a) => a.id === album.id)).toBe(true);
      await http()
        .delete(A(`/items/${item.id}`))
        .set(bearer(president))
        .expect(204);
      expect((await publicAlbums()).some((a) => a.id === album.id)).toBe(false);
    });

    it('edits album details and validates them', async () => {
      const album = await newAlbum('Typo albm');
      const r = await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({
          title: 'Fixed album',
          category: 'Event',
          eventDate: '2026-03-01',
        })
        .expect(200);
      expect(r.body).toMatchObject({
        title: 'Fixed album',
        category: 'Event',
        eventDate: '2026-03-01',
      });
      await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({ eventDate: null })
        .expect(200);
      await http()
        .patch(A(`/albums/${album.id}`))
        .set(bearer(president))
        .send({ title: 'x' })
        .expect(400);
    });

    it('refuses uploads over the media budget', async () => {
      const usage = (
        await http().get(A('/usage')).set(bearer(president)).expect(200)
      ).body as { usedBytes: number; budgetBytes: number };
      expect(usage.usedBytes).toBeGreaterThan(0);
      expect(usage.budgetBytes).toBe(400 * 1024 * 1024);
      const album = await newAlbum('Budget album');
      process.env.MEDIA_BUDGET_BYTES = String(usage.usedBytes + 100);
      try {
        const r = await uploadPhoto(album.id).expect(413);
        expect(JSON.stringify(r.body)).toContain('Media storage is full');
      } finally {
        delete process.env.MEDIA_BUDGET_BYTES;
      }
      await uploadPhoto(album.id).expect(201);
    });

    it('keeps dashboard photo URLs stable so browsers can cache them', async () => {
      const album = await newAlbum('Stable urls');
      await uploadPhoto(album.id).expect(201);
      const first = (await adminAlbum(album.id)).items[0].photo!.full;
      await new Promise((r) => setTimeout(r, 1100));
      const second = (await adminAlbum(album.id)).items[0].photo!.full;
      expect(second).toBe(first);
      const res = await http().get(`/api${first}`).expect(200);
      expect(res.headers['cache-control']).toMatch(/^private, max-age=\d+$/);
    });

    it('returns a single album for the editor', async () => {
      const album = await newAlbum('Single album');
      await uploadPhoto(album.id).expect(201);
      const one = (
        await http()
          .get(A(`/albums/${album.id}`))
          .set(bearer(president))
          .expect(200)
      ).body as Album;
      expect(one).toMatchObject({ id: album.id, title: 'Single album' });
      expect(one.items).toHaveLength(1);
      await http()
        .get(A('/albums/00000000-0000-4000-8000-000000000000'))
        .set(bearer(president))
        .expect(404);
    });

    it('never lets two simultaneous uploads overshoot the budget', async () => {
      const album = await newAlbum('Race album');
      const { usedBytes } = (
        await http().get(A('/usage')).set(bearer(president)).expect(200)
      ).body as { usedBytes: number };
      // Room for exactly one photo (full + small = 2 x PNG).
      process.env.MEDIA_BUDGET_BYTES = String(usedBytes + PNG.length * 2 + 10);
      try {
        const results = await Promise.all([
          uploadPhoto(album.id),
          uploadPhoto(album.id),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([201, 413]);
      } finally {
        delete process.env.MEDIA_BUDGET_BYTES;
      }
    });

    it('applies simultaneous moves one after the other', async () => {
      const album = await newAlbum('Move race album');
      const ids: string[] = [];
      for (let k = 0; k < 4; k++) {
        ids.push(((await uploadPhoto(album.id).expect(201)).body as Item).id);
      }
      const last = ids[3];
      const moveUp = () =>
        http()
          .post(A(`/items/${last}/move`))
          .set(bearer(president))
          .send({ direction: 'up' })
          .expect(204);
      await Promise.all([moveUp(), moveUp()]);
      const order = (await adminAlbum(album.id)).items.map((i) => i.id);
      expect(order.indexOf(last)).toBe(1);
      expect([...order].sort()).toEqual([...ids].sort());
    });

    it('lists categories', async () => {
      const cats = (
        await http().get(A('/categories')).set(bearer(president)).expect(200)
      ).body as string[];
      expect(cats).toEqual(
        expect.arrayContaining([
          'Awards',
          'Contest',
          'Event',
          'Hackathon',
          'Workshop',
        ]),
      );
      expect([...cats].sort()).toEqual(cats);
    });
  });

  describe('events', () => {
    type Ev = {
      id: string;
      title: string;
      phase: 'upcoming' | 'live' | 'past';
      registration: 'open' | 'waitlist' | 'closed';
      attendance: number | null;
      coverUrl: string | null;
      confirmed: number;
      waitlisted: number;
      cancelled: boolean;
      published?: boolean;
    };
    type EventLists = { upcoming: Ev[]; live: Ev[]; past: Ev[] };
    const E = (path = '') => `/api/admin/events${path}`;
    const inHours = (h: number) =>
      new Date(Date.now() + h * 3600 * 1000).toISOString();
    const lists = async () =>
      (await http().get('/api/events').expect(200)).body as EventLists;
    const createEvent = async (fields: Record<string, unknown> = {}) =>
      (
        await http()
          .post(E())
          .set(bearer(president))
          .send({
            title: 'Test Event',
            category: 'Workshop',
            startsAt: inHours(48),
            ...fields,
          })
          .expect(201)
      ).body as Ev;
    const publish = (id: string, extra: Record<string, unknown> = {}) =>
      http()
        .patch(E(`/${id}`))
        .set(bearer(president))
        .send({ published: true, venue: 'Hall A', ...extra })
        .expect(200);

    it('seeds the 4 past events', async () => {
      const l = await lists();
      expect(l.past.map((e) => e.title)).toEqual([
        'Season Orientation 2026',
        'AI Catalyst with Dotpy 2025',
        'Battery Tech with Schneider Electric 2025',
        'Orientation Day 2025',
      ]);
      expect(
        l.past.find((e) => e.title.startsWith('AI Catalyst'))!.attendance,
      ).toBe(200);
      expect(l.upcoming).toEqual([]);
      expect(l.past.every((e) => e.registration === 'closed')).toBe(true);
    });

    it('requires events.manage', async () => {
      const m = await login('member@test.dev', 'password123');
      await http().get(E()).set(bearer(m)).expect(403);
      await http()
        .post(E())
        .set(bearer(m))
        .send({ title: 'X event', category: 'Workshop', startsAt: inHours(5) })
        .expect(403);
    });

    it('creates a hidden draft and publishes it', async () => {
      const ev = await createEvent({ title: 'Draft Hackathon' });
      expect(ev.published).toBe(false);
      expect((await lists()).upcoming.some((e) => e.id === ev.id)).toBe(false);
      await http().get(`/api/events/${ev.id}`).expect(404);
      await publish(ev.id);
      const up = (await lists()).upcoming.find((e) => e.id === ev.id)!;
      expect(up.registration).toBe('open');
      await http().get(`/api/events/${ev.id}`).expect(200);
    });

    it('computes upcoming/live/past from dates', async () => {
      const live = await createEvent({
        title: 'Live now',
        startsAt: inHours(-1),
      });
      const done = await createEvent({ title: 'Done', startsAt: inHours(-4) });
      await publish(live.id);
      await publish(done.id);
      const l = await lists();
      expect(l.live.map((e) => e.id)).toContain(live.id);
      expect(l.past.map((e) => e.id)).toContain(done.id);
      expect(l.live.find((e) => e.id === live.id)!.registration).toBe('closed');
    });

    it('uploads a cover counted in the media budget', async () => {
      const ev = await createEvent({ title: 'Covered' });
      const before = (
        (await http().get('/api/admin/media/usage').set(bearer(president)))
          .body as {
          usedBytes: number;
        }
      ).usedBytes;
      await http()
        .post(E(`/${ev.id}/cover`))
        .set(bearer(president))
        .attach('file', Buffer.from('nope'), 'x.png')
        .expect(400);
      const up = await http()
        .post(E(`/${ev.id}/cover`))
        .set(bearer(president))
        .attach('file', PNG_1PX, 'c.png')
        .expect(201);
      const coverUrl = (up.body as Ev).coverUrl!;
      // Not published yet: the address carries a pass.
      expect(coverUrl).toMatch(
        new RegExp(`^/events/${ev.id}/cover\\?v=1&t=[\\w.-]+$`),
      );
      const img = await http().get(`/api${coverUrl}`).expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(img.headers['cache-control']).toMatch(/^private/);
      const after = (
        (await http().get('/api/admin/media/usage').set(bearer(president)))
          .body as {
          usedBytes: number;
        }
      ).usedBytes;
      expect(after - before).toBe(PNG_1PX.length);
    });

    type Ticket = {
      status: 'confirmed' | 'waitlisted' | 'cancelled';
      position: number | null;
      name: string;
      qr: string | null;
      checkedInAt: string | null;
      event: Ev;
    };
    const student = (email: string, extra: Record<string, unknown> = {}) => ({
      name: 'Student Name',
      email,
      answers: {
        phone: '+20 100 000 0000',
        faculty: 'Computer Science',
        year: '3',
      },
      website: '',
      ...extra,
    });
    const register = (
      id: string,
      email: string,
      extra: Record<string, unknown> = {},
    ) => http().post(`/api/events/${id}/register`).send(student(email, extra));
    const ticket = async (code: string) =>
      (await http().get(`/api/tickets/${code}`).expect(200)).body as Ticket;
    const openEvent = async (fields: Record<string, unknown> = {}) => {
      const ev = await createEvent({ title: 'Open Event' });
      await publish(ev.id, fields);
      return ev;
    };

    it('registers and emails a ticket with a QR attachment', async () => {
      const ev = await openEvent();
      const r = await register(ev.id, 'ticket@test.dev').expect(201);
      const { ticketCode, status } = r.body as {
        ticketCode: string;
        status: string;
      };
      expect(status).toBe('confirmed');
      const mail = lastMailTo('ticket@test.dev')!;
      expect(mail.subject).toMatch(/ticket/i);
      expect(mail.attachments?.[0]).toMatchObject({
        cid: 'ticket-qr',
        filename: 'ticket-qr.png',
      });
      expect(mail.html).toContain('cid:ticket-qr');
      expect(mail.text).toContain(`/tickets/${ticketCode}`);
      const t = await ticket(ticketCode);
      expect(t).toMatchObject({
        status: 'confirmed',
        position: null,
        name: 'Student Name',
      });
      expect(t.qr).toMatch(/^data:image\/png;base64,/);
      await http().get('/api/tickets/not-a-real-code').expect(404);
    });

    it('treats the same email in any case as one person', async () => {
      const ev = await openEvent();
      await register(ev.id, ' Mona@Example.com ').expect(201);
      const before = outbox.length;
      const dup = await register(ev.id, 'mona@example.com').expect(409);
      expect((dup.body as { message: string }).message).toMatch(
        /already registered/,
      );
      expect(outbox.length).toBe(before + 1);
      expect(outbox[outbox.length - 1].to).toBe('mona@example.com');
      // Asking again straight away doesn't email them again.
      const again = await register(ev.id, 'mona@example.com').expect(409);
      expect((again.body as { message: string }).message).toMatch(
        /already registered.*Check your inbox/,
      );
      expect(outbox.length).toBe(before + 1);
    });

    it('asks the human check before registering anyone', async () => {
      const ev = await openEvent();
      const check = jest
        .spyOn(app.get(CaptchaService), 'assert')
        .mockRejectedValue(new BadRequestException('not human'));
      const before = outbox.length;
      await register(ev.id, 'robot@example.com', {
        captchaToken: 'tok',
      }).expect(400);
      expect(check).toHaveBeenCalledWith('tok');
      expect(outbox.length).toBe(before);
      check.mockRestore();
      await register(ev.id, 'robot@example.com', {
        captchaToken: 'tok',
      }).expect(201);
    });

    it('rejects honeypot and closed registration', async () => {
      const ev = await openEvent();
      await register(ev.id, 'bot@test.dev', { website: 'http://spam' }).expect(
        400,
      );
      await register(ev.id, 'nophone@test.dev', { phone: 'call me' }).expect(
        400,
      );
      await register(ev.id, 'nofac@test.dev', { faculty: '' }).expect(400);
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ registrationOpen: false })
        .expect(200);
      await register(ev.id, 'late@test.dev').expect(400);
      const draft = await createEvent({ title: 'Draft only' });
      await register(draft.id, 'draft@test.dev').expect(404);
    });

    it('waitlists when full and auto-promotes on cancel', async () => {
      const ev = await openEvent({ capacity: 1 });
      const a = (await register(ev.id, 'a@wl.dev').expect(201)).body as {
        ticketCode: string;
      };
      const b = (await register(ev.id, 'b@wl.dev').expect(201)).body as {
        ticketCode: string;
        status: string;
      };
      expect(b.status).toBe('waitlisted');
      expect(lastMailTo('b@wl.dev')!.subject).toMatch(/waiting list/i);
      expect((await ticket(b.ticketCode)).position).toBe(1);
      const pub = (await http().get(`/api/events/${ev.id}`)).body as Ev;
      expect(pub).toMatchObject({
        registration: 'waitlist',
        confirmed: 1,
        waitlisted: 1,
      });
      await http().post(`/api/tickets/${a.ticketCode}/cancel`).expect(200);
      expect((await ticket(a.ticketCode)).status).toBe('cancelled');
      expect((await ticket(b.ticketCode)).status).toBe('confirmed');
      const promoted = lastMailTo('b@wl.dev')!;
      expect(promoted.subject).toMatch(/ticket/i);
      expect(promoted.attachments?.[0]?.cid).toBe('ticket-qr');
    });

    it('gives the last seat to only one person', async () => {
      const ev = await openEvent({ capacity: 1 });
      const results = await Promise.all([
        register(ev.id, 'race1@test.dev'),
        register(ev.id, 'race2@test.dev'),
      ]);
      const statuses = results
        .map((r) => (r.body as { status: string }).status)
        .sort();
      expect(statuses).toEqual(['confirmed', 'waitlisted']);
    });

    it('raising capacity promotes the waiting list', async () => {
      const ev = await openEvent({ capacity: 1 });
      await register(ev.id, 'cap1@test.dev').expect(201);
      const w = (await register(ev.id, 'cap2@test.dev').expect(201)).body as {
        ticketCode: string;
      };
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ capacity: 2 })
        .expect(200);
      expect((await ticket(w.ticketCode)).status).toBe('confirmed');
      expect(lastMailTo('cap2@test.dev')!.subject).toMatch(/ticket/i);
    });

    it('refuses lowering capacity below confirmed and unpublishing with registrations', async () => {
      const ev = await openEvent({ capacity: 5 });
      await register(ev.id, 'low1@test.dev').expect(201);
      await register(ev.id, 'low2@test.dev').expect(201);
      const r = await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ capacity: 1 })
        .expect(400);
      expect((r.body as { message: string }).message).toMatch(
        /2 people already confirmed/,
      );
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ published: false })
        .expect(400);
    });

    it('deletes only events without registrations; cancel emails everyone', async () => {
      const empty = await openEvent();
      await http()
        .delete(E(`/${empty.id}`))
        .set(bearer(president))
        .expect(204);
      const ev = await openEvent({ capacity: 1 });
      await register(ev.id, 'del1@test.dev').expect(201);
      await register(ev.id, 'del2@test.dev').expect(201);
      const r = await http()
        .delete(E(`/${ev.id}`))
        .set(bearer(president))
        .expect(409);
      expect((r.body as { message: string }).message).toMatch(
        /cancel the event instead/,
      );
      await http()
        .post(E(`/${ev.id}/cancel`))
        .set(bearer(president))
        .expect(200);
      expect(lastMailTo('del1@test.dev')!.subject).toMatch(/cancelled/i);
      expect(lastMailTo('del2@test.dev')!.subject).toMatch(/cancelled/i);
      const pub = (await http().get(`/api/events/${ev.id}`)).body as Ev;
      expect(pub).toMatchObject({ cancelled: true, registration: 'closed' });
      await register(ev.id, 'del3@test.dev').expect(400);
    });

    it('notifies registrants of a date change and resets reminders', async () => {
      const ev = await openEvent();
      await register(ev.id, 'change@test.dev').expect(201);
      const before = outbox.length;
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ title: 'Renamed only', notifyChanges: true })
        .expect(200);
      expect(outbox.length).toBe(before); // no date/venue change -> no email
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ startsAt: inHours(72), notifyChanges: true })
        .expect(200);
      expect(lastMailTo('change@test.dev')!.subject).toMatch(/changed/i);
      const quiet = outbox.length;
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ venue: 'Hall B', notifyChanges: false })
        .expect(200);
      expect(outbox.length).toBe(quiet);
    });

    it('refuses cancelling after the event started', async () => {
      const ev = await openEvent();
      const t = (await register(ev.id, 'started@test.dev').expect(201))
        .body as { ticketCode: string };
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ startsAt: inHours(-1) })
        .expect(200);
      const r = await http()
        .post(`/api/tickets/${t.ticketCode}/cancel`)
        .expect(400);
      expect((r.body as { message: string }).message).toMatch(
        /already started/,
      );
    });

    type RegRow = {
      id: string;
      name: string;
      email: string;
      status: string;
      position: number | null;
      ticketUrl: string;
      checkedInAt: string | null;
      hasAccount: boolean;
    };
    type CheckIn = {
      result: string;
      registration?: {
        id: string;
        name: string;
        status: string;
        checkedInAt: string | null;
      };
      checkedIn: number;
      confirmed: number;
    };
    let volunteer = '';
    const regs = async (id: string, token = president) =>
      (
        (
          await http()
            .get(E(`/${id}/registrations`))
            .set(bearer(token))
            .expect(200)
        ).body as {
          registrations: RegRow[];
        }
      ).registrations;
    const scan = async (id: string, code: string, token = president) =>
      (
        await http()
          .post(E(`/${id}/checkin`))
          .set(bearer(token))
          .send({ code })
          .expect(200)
      ).body as CheckIn;

    it('flags registrants who already have an MSP account', async () => {
      const ev = await openEvent();
      // The President's account email, typed in a different case.
      await register(ev.id, 'BOSS@test.dev').expect(201);
      await register(ev.id, 'newcomer@test.dev').expect(201);
      const list = await regs(ev.id);
      const by = (email: string) => list.find((r) => r.email === email)!;
      expect(by('boss@test.dev').hasAccount).toBe(true);
      expect(by('newcomer@test.dev').hasAccount).toBe(false);
    });

    it('lets a check-in-only role list and check in, nothing more', async () => {
      const role = (
        await http()
          .post('/api/roles')
          .set(bearer(president))
          .send({ name: 'Door Volunteer', permissions: ['events.checkin'] })
          .expect(201)
      ).body as { id: string };
      volunteer = await inviteAndJoin(
        president,
        'door@test.dev',
        [role.id],
        'door-pass-1',
      );
      const ev = await openEvent({ capacity: 3 });
      const t = (await register(ev.id, 'guest1@test.dev').expect(201)).body as {
        ticketCode: string;
      };
      const list = await regs(ev.id, volunteer);
      expect(list[0]).toMatchObject({
        email: 'guest1@test.dev',
        status: 'confirmed',
      });
      // Ticket links let anyone cancel the registration: managers only.
      expect(list[0].ticketUrl).toBeUndefined();
      expect((await regs(ev.id))[0].ticketUrl).toContain(
        `/tickets/${t.ticketCode}`,
      );
      expect((await scan(ev.id, t.ticketCode, volunteer)).result).toBe(
        'checked_in',
      );
      await http()
        .get(E(`/${ev.id}/registrations.csv`))
        .set(bearer(volunteer))
        .expect(403);
      await http()
        .post(`/api/admin/registrations/${list[0].id}/promote`)
        .set(bearer(volunteer))
        .expect(403);
      await http()
        .post(`/api/admin/registrations/${list[0].id}/cancel`)
        .set(bearer(volunteer))
        .expect(403);
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(volunteer))
        .send({ title: 'Nope nope' })
        .expect(403);
      await http().get(E()).set(bearer(volunteer)).expect(403);
    });

    it('checks in by scanning once', async () => {
      const ev = await openEvent();
      const t = (await register(ev.id, 'scan@test.dev').expect(201)).body as {
        ticketCode: string;
      };
      const first = await scan(
        ev.id,
        `http://localhost:3001/tickets/${t.ticketCode}`,
      );
      expect(first).toMatchObject({
        result: 'checked_in',
        checkedIn: 1,
        confirmed: 1,
      });
      const again = await scan(ev.id, t.ticketCode);
      expect(again.result).toBe('already');
      expect(again.registration?.checkedInAt).toBeTruthy();
      const byId = (
        await http()
          .post(`/api/admin/registrations/${first.registration!.id}/checkin`)
          .set(bearer(president))
          .expect(200)
      ).body as CheckIn;
      expect(byId.result).toBe('already');
    });

    it('refuses waitlisted, cancelled, wrong event and unknown codes', async () => {
      const ev = await openEvent({ capacity: 1 });
      const other = await openEvent();
      const a = (await register(ev.id, 'w1@test.dev').expect(201)).body as {
        ticketCode: string;
      };
      const b = (await register(ev.id, 'w2@test.dev').expect(201)).body as {
        ticketCode: string;
      };
      const c = (await register(other.id, 'w3@test.dev').expect(201)).body as {
        ticketCode: string;
      };
      expect((await scan(ev.id, b.ticketCode)).result).toBe('waitlisted');
      expect((await scan(ev.id, c.ticketCode)).result).toBe('wrong_event');
      expect((await scan(ev.id, 'nonsense-code')).result).toBe('invalid');
      await http().post(`/api/tickets/${a.ticketCode}/cancel`).expect(200);
      expect((await scan(ev.id, a.ticketCode)).result).toBe('cancelled');
      expect((await ticket(c.ticketCode)).checkedInAt).toBeNull();
    });

    it('exports registrations as CSV for Excel', async () => {
      const ev = await openEvent();
      await register(ev.id, 'csv@test.dev', { name: 'مريم خالد' }).expect(201);
      const res = await http()
        .get(E(`/${ev.id}/registrations.csv`))
        .set(bearer(president))
        .expect(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toMatch(
        /attachment; filename=".+\.csv"/,
      );
      const text = res.text;
      expect(text.charCodeAt(0)).toBe(0xfeff);
      const [header, row] = text.slice(1).trim().split('\r\n');
      expect(header).toBe(
        'Name,Email,Phone,Faculty,Academic year,Status,Registered at,Checked in at',
      );
      expect(row).toContain('مريم خالد');
      expect(row).toContain('csv@test.dev');
    });

    it('lets managers move people in and cancel them, with emails', async () => {
      const ev = await openEvent({ capacity: 1 });
      await register(ev.id, 'm1@test.dev').expect(201);
      await register(ev.id, 'm2@test.dev').expect(201);
      await register(ev.id, 'm3@test.dev').expect(201);
      let list = await regs(ev.id);
      const m2 = list.find((r) => r.email === 'm2@test.dev')!;
      expect(m2).toMatchObject({ status: 'waitlisted', position: 1 });
      await http()
        .post(`/api/admin/registrations/${m2.id}/promote`)
        .set(bearer(president))
        .expect(204);
      expect(lastMailTo('m2@test.dev')!.subject).toMatch(/ticket/i);
      list = await regs(ev.id);
      expect(list.filter((r) => r.status === 'confirmed')).toHaveLength(2); // allowed past capacity
      const m1 = list.find((r) => r.email === 'm1@test.dev')!;
      await http()
        .post(`/api/admin/registrations/${m1.id}/cancel`)
        .set(bearer(president))
        .expect(204);
      expect(lastMailTo('m1@test.dev')!.subject).toMatch(
        /registration cancelled/i,
      );
      list = await regs(ev.id);
      // still 1 confirmed over capacity, so m3 stays on the waiting list
      expect(list.find((r) => r.email === 'm3@test.dev')!.status).toBe(
        'waitlisted',
      );
    });

    it('emails reminders the day before, once, only to confirmed people', async () => {
      const runCron = (auth?: string) => {
        const req = http().get('/api/cron/event-reminders');
        return auth ? req.set('Authorization', auth) : req;
      };
      process.env.CRON_SECRET = 'cron-test-secret';
      try {
        await runCron().expect(401);
        await runCron('Bearer wrong').expect(401);
        const tomorrow = await openEvent({
          capacity: 2,
          startsAt: inHours(24),
        });
        const today = await openEvent({ startsAt: inHours(0.05) });
        const later = await openEvent({ startsAt: inHours(49) });
        for (const who of ['r1', 'r2', 'r3', 'r4']) {
          await register(tomorrow.id, `${who}@remind.dev`).expect(201);
        }
        const r4 = (await regs(tomorrow.id)).find(
          (r) => r.email === 'r4@remind.dev',
        )!;
        await http()
          .post(`/api/admin/registrations/${r4.id}/cancel`)
          .set(bearer(president))
          .expect(204);
        await register(today.id, 'today@remind.dev').expect(201);
        await register(later.id, 'later@remind.dev').expect(201);

        const first = (await runCron('Bearer cron-test-secret').expect(200))
          .body as {
          sent: number;
          failed: number;
          remaining: number;
        };
        expect(first).toEqual({ sent: 2, failed: 0, remaining: 0 });
        for (const who of ['r1', 'r2']) {
          const m = lastMailTo(`${who}@remind.dev`)!;
          expect(m.subject).toMatch(/^Tomorrow:/);
          expect(m.attachments?.[0]?.cid).toBe('ticket-qr');
        }
        expect(lastMailTo('r3@remind.dev')!.subject).not.toMatch(/^Tomorrow:/);
        expect(lastMailTo('today@remind.dev')!.subject).not.toMatch(
          /^Tomorrow:/,
        );
        expect(lastMailTo('later@remind.dev')!.subject).not.toMatch(
          /^Tomorrow:/,
        );

        const second = (await runCron('Bearer cron-test-secret').expect(200))
          .body as { sent: number };
        expect(second.sent).toBe(0);
      } finally {
        delete process.env.CRON_SECRET;
      }
    });

    it('allows a busy room on one network to register (30/min per IP)', () => {
      const limit = Reflect.getMetadata(
        'THROTTLER:LIMITdefault',
        // Reading decorator metadata only; the method is never called.
        // eslint-disable-next-line @typescript-eslint/unbound-method
        PublicEventsController.prototype.register,
      ) as number;
      expect(limit).toBeGreaterThanOrEqual(30);
    });

    it('stops filling seats from the waiting list once the event has started', async () => {
      const ev = await openEvent({ capacity: 1 });
      const first = (await register(ev.id, 'late1@test.dev').expect(201))
        .body as { ticketCode: string };
      await register(ev.id, 'late2@test.dev').expect(201);
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ startsAt: inHours(-1) })
        .expect(200);
      const firstRow = (await regs(ev.id)).find(
        (r) => r.email === 'late1@test.dev',
      )!;
      await http()
        .post(`/api/admin/registrations/${firstRow.id}/cancel`)
        .set(bearer(president))
        .expect(204);
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ capacity: 5 })
        .expect(200);
      const second = (await regs(ev.id)).find(
        (r) => r.email === 'late2@test.dev',
      )!;
      expect(second.status).toBe('waitlisted');
      expect(lastMailTo('late2@test.dev')!.subject).toMatch(/waiting list/i);
      expect(first.ticketCode).toBeTruthy();
    });

    it("won't move anyone in on a cancelled event", async () => {
      const ev = await openEvent({ capacity: 1 });
      await register(ev.id, 'cx1@test.dev').expect(201);
      await register(ev.id, 'cx2@test.dev').expect(201);
      await http()
        .post(E(`/${ev.id}/cancel`))
        .set(bearer(president))
        .expect(200);
      const w = (await regs(ev.id)).find((r) => r.email === 'cx2@test.dev')!;
      await http()
        .post(`/api/admin/registrations/${w.id}/promote`)
        .set(bearer(president))
        .expect(400);
      expect(lastMailTo('cx2@test.dev')!.subject).toMatch(/cancelled/i);
    });

    it('finishes cancellation emails that failed the first time', async () => {
      process.env.CRON_SECRET = 'cron-test-secret';
      try {
        const ev = await openEvent();
        await register(ev.id, 'cn1@test.dev').expect(201);
        await register(ev.id, 'cn2@test.dev').expect(201);
        await register(ev.id, 'cn3@test.dev').expect(201);
        failMailTo.add('cn2@test.dev');
        failMailTo.add('cn3@test.dev');
        await http()
          .post(E(`/${ev.id}/cancel`))
          .set(bearer(president))
          .expect(200);
        expect(lastMailTo('cn1@test.dev')!.subject).toMatch(/cancelled/i);
        failMailTo.delete('cn2@test.dev');
        // Pressing "Cancel event" again finishes the job...
        await http()
          .post(E(`/${ev.id}/cancel`))
          .set(bearer(president))
          .expect(200);
        expect(lastMailTo('cn2@test.dev')!.subject).toMatch(/cancelled/i);
        failMailTo.delete('cn3@test.dev');
        // ...and so does the daily run, without emailing anyone twice.
        await http()
          .get('/api/cron/event-reminders')
          .set('Authorization', 'Bearer cron-test-secret')
          .expect(200);
        expect(lastMailTo('cn3@test.dev')!.subject).toMatch(/cancelled/i);
        const cancelled = (to: string) =>
          outbox.filter((m) => m.to === to && /cancelled/i.test(m.subject))
            .length;
        expect([
          cancelled('cn1@test.dev'),
          cancelled('cn2@test.dev'),
          cancelled('cn3@test.dev'),
        ]).toEqual([1, 1, 1]);
      } finally {
        failMailTo.clear();
        delete process.env.CRON_SECRET;
      }
    });

    it('does not re-send reminders when only the end time changes', async () => {
      process.env.CRON_SECRET = 'cron-test-secret';
      try {
        const ev = await openEvent({ startsAt: inHours(24) });
        await register(ev.id, 'endonly@test.dev').expect(201);
        const cron = () =>
          http()
            .get('/api/cron/event-reminders')
            .set('Authorization', 'Bearer cron-test-secret')
            .expect(200);
        await cron();
        await http()
          .patch(E(`/${ev.id}`))
          .set(bearer(president))
          .send({ endsAt: inHours(27) })
          .expect(200);
        await cron();
        expect(
          outbox.filter(
            (m) => m.to === 'endonly@test.dev' && /^Tomorrow:/.test(m.subject),
          ).length,
        ).toBe(1);
      } finally {
        delete process.env.CRON_SECRET;
      }
    });

    it("registers with the event's form answers", async () => {
      const ev = await openEvent();
      const pub = (await http().get(`/api/events/${ev.id}`).expect(200))
        .body as { form: { id: string }[] };
      expect(pub.form.map((q) => q.id)).toEqual(['phone', 'faculty', 'year']);
      const missing = await register(ev.id, 'form1@test.dev', {
        answers: { phone: '+20 1', faculty: 'CS' },
      }).expect(400);
      expect((missing.body as { message: string }).message).toMatch(
        /"Academic year" is required/,
      );
      const ghost = await register(ev.id, 'form1@test.dev', {
        answers: { phone: '+20 1', faculty: 'CS', year: '3', ghost: 'x' },
      }).expect(400);
      expect((ghost.body as { message: string }).message).toMatch(
        /reload the page/,
      );
      await register(ev.id, 'form1@test.dev').expect(201);
      const mine = (
        await http()
          .get(E(`/${ev.id}/registrations`))
          .set(bearer(president))
          .expect(200)
      ).body as {
        form: { id: string }[];
        registrations: { answers?: Record<string, string> }[];
      };
      expect(mine.form.map((q) => q.id)).toEqual(['phone', 'faculty', 'year']);
      expect(mine.registrations[0].answers!.faculty).toBe('Computer Science');
      const theirs = (
        await http()
          .get(E(`/${ev.id}/registrations`))
          .set(bearer(volunteer))
          .expect(200)
      ).body as {
        form: unknown[];
        registrations: { answers?: unknown }[];
      };
      expect(theirs.form).toEqual([]);
      expect(theirs.registrations[0]).not.toHaveProperty('answers');
    });

    it('CSV has a column per question', async () => {
      const ev = await openEvent();
      await register(ev.id, 'csvq@test.dev').expect(201);
      const csv = await http()
        .get(E(`/${ev.id}/registrations.csv`))
        .set(bearer(president))
        .expect(200);
      expect(csv.text.replace(/^\uFEFF/, '').split('\r\n')[0]).toMatch(
        /^Name,Email,Phone,Faculty,Academic year,Status,/,
      );
      expect(csv.text).toContain('Computer Science');
    });

    const saveForm = (id: string, questions: unknown, token = president) =>
      http()
        .put(E(`/${id}/form`))
        .set(bearer(token))
        .send({ questions });
    const PHONE = {
      id: 'phone',
      type: 'short',
      title: 'Phone',
      required: true,
    };
    const answersFor = (extra: Record<string, unknown>) => ({
      answers: { phone: '+20 1', ...extra },
    });

    it('the publisher edits the form', async () => {
      const ev = await openEvent();
      const track = {
        id: 'track',
        type: 'choice',
        title: 'Which track?',
        required: true,
        options: ['AI', 'Web'],
      };
      const saved = await saveForm(ev.id, [PHONE, track]).expect(200);
      expect(
        (saved.body as { form: { id: string }[] }).form.map((q) => q.id),
      ).toEqual(['phone', 'track']);
      const pub = (await http().get(`/api/events/${ev.id}`)).body as {
        form: { id: string }[];
      };
      expect(pub.form.map((q) => q.id)).toEqual(['phone', 'track']);
      await saveForm(ev.id, [PHONE], volunteer).expect(403);
      await register(
        ev.id,
        'edit1@test.dev',
        answersFor({ track: 'Cloud' }),
      ).expect(400);
      await register(
        ev.id,
        'edit1@test.dev',
        answersFor({ track: 'AI' }),
      ).expect(201);
    });

    it('locks the type of answered questions', async () => {
      const ev = await openEvent();
      await saveForm(ev.id, [PHONE]).expect(200);
      await register(ev.id, 'lock1@test.dev', answersFor({})).expect(201);
      const r = await saveForm(ev.id, [{ ...PHONE, type: 'paragraph' }]).expect(
        409,
      );
      expect((r.body as { message: string }).message).toMatch(
        /can't change the type of "Phone"/,
      );
      const admin = (
        await http()
          .get(E(`/${ev.id}`))
          .set(bearer(president))
          .expect(200)
      ).body as { answeredQuestionIds: string[] };
      expect(admin.answeredQuestionIds).toContain('phone');
    });

    it('keeps answers to removed questions in the CSV', async () => {
      const ev = await openEvent();
      await register(ev.id, 'rm1@test.dev', {
        answers: { phone: '+20 1', faculty: 'Engineering', year: '2' },
      }).expect(201);
      await saveForm(ev.id, [
        PHONE,
        { id: 'year', type: 'short', title: 'Academic year', required: true },
        { id: 'fac2', type: 'short', title: 'Faculty', required: false },
      ]).expect(200);
      await register(ev.id, 'rm2@test.dev', {
        answers: { phone: '+20 2', year: '1', fac2: 'Medicine' },
      }).expect(201);
      const csv = await http()
        .get(E(`/${ev.id}/registrations.csv`))
        .set(bearer(president))
        .expect(200);
      const [header, first, second] = csv.text.slice(1).trim().split('\r\n');
      expect(header).toMatch(
        /^Name,Email,Phone,Academic year,Faculty,Faculty \(removed\),Status,/,
      );
      expect(first).toContain(',Engineering,');
      expect(second).toContain(',Medicine,');
      const list = (
        await http()
          .get(E(`/${ev.id}/registrations`))
          .set(bearer(president))
          .expect(200)
      ).body as { removedQuestions: { id: string; title: string }[] };
      expect(list.removedQuestions).toEqual([
        { id: 'faculty', title: 'Faculty' },
      ]);
    });

    it('refuses invalid forms', async () => {
      const ev = await openEvent();
      const many = Array.from({ length: 31 }, (_, i) => ({
        id: `q${i}`,
        type: 'short',
        title: `Q${i}`,
        required: false,
      }));
      await saveForm(ev.id, many).expect(400);
      await saveForm(ev.id, 'nope').expect(400);
    });

    it('serves the cover of an unpublished event only with a pass', async () => {
      const ev = await createEvent({ title: 'Secret launch' });
      const other = await createEvent({ title: 'Other draft' });
      const upload = (id: string) =>
        http()
          .post(E(`/${id}/cover`))
          .set(bearer(president))
          .attach('file', PNG_1PX, 'c.png')
          .expect(201);
      const draftUrl = ((await upload(ev.id)).body as Ev).coverUrl!;
      const otherUrl = ((await upload(other.id)).body as Ev).coverUrl!;
      const bare = `/api/events/${ev.id}/cover`;
      // Knowing the event's ID is not enough...
      await http().get(bare).expect(404);
      await http().get(`${bare}?v=1`).expect(404);
      await http().get(`${bare}?t=nonsense`).expect(404);
      // ...nor is a pass for another event, or a login token.
      const otherPass = otherUrl.split('&t=')[1];
      await http().get(`${bare}?t=${otherPass}`).expect(404);
      await http().get(`${bare}?t=${president}`).expect(404);
      await http().get(`/api${draftUrl}`).expect(200);
      // The dashboard list carries the pass as well.
      const listed = (
        (await http().get(E('')).set(bearer(president)).expect(200))
          .body as Ev[]
      ).find((e) => e.id === ev.id)!;
      await http().get(`/api${listed.coverUrl}`).expect(200);

      // Once published, the cover is public and needs no pass.
      const pub = await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ published: true })
        .expect(200);
      const publicUrl = (pub.body as Ev).coverUrl!;
      expect(publicUrl).not.toContain('&t=');
      const img = await http().get(`/api${publicUrl}`).expect(200);
      expect(img.headers['cache-control']).toMatch(/^public/);
      // Unpublished again: closed again.
      await http()
        .patch(E(`/${ev.id}`))
        .set(bearer(president))
        .send({ published: false })
        .expect(200);
      await http().get(`/api${publicUrl}`).expect(404);
    });

    it('duplicates an event with its form as a draft, without people', async () => {
      const ev = await openEvent({
        capacity: 40,
        description: 'Build things.',
        partners: ['Microsoft'],
      });
      await http()
        .post(E(`/${ev.id}/cover`))
        .set(bearer(president))
        .attach('file', PNG_1PX, 'c.png')
        .expect(201);
      const form = [
        PHONE,
        {
          id: 'track',
          type: 'choice',
          title: 'Which track?',
          required: true,
          options: ['AI', 'Web'],
          other: true,
        },
      ];
      await saveForm(ev.id, form).expect(200);
      await register(
        ev.id,
        'dup1@test.dev',
        answersFor({ track: 'AI' }),
      ).expect(201);
      await http()
        .post(E(`/${ev.id}/duplicate`))
        .set(bearer(volunteer))
        .expect(403);
      const copy = (
        await http()
          .post(E(`/${ev.id}/duplicate`))
          .set(bearer(president))
          .expect(201)
      ).body as Ev & {
        published: boolean;
        form: { id: string; options?: string[] }[];
        registrationDeadline: string | null;
      };
      expect(copy.id).not.toBe(ev.id);
      expect(copy).toMatchObject({
        title: 'Open Event (copy)',
        published: false,
        capacity: 40,
        description: 'Build things.',
        partners: ['Microsoft'],
        confirmed: 0,
        cancelled: false,
        registrationDeadline: null,
      });
      expect(copy.form).toEqual(form);
      expect(copy.coverUrl).toMatch(new RegExp(`^/events/${copy.id}/cover`));
      await http().get(`/api${copy.coverUrl}`).expect(200);
      const people = (
        await http()
          .get(E(`/${copy.id}/registrations`))
          .set(bearer(president))
          .expect(200)
      ).body as { registrations: unknown[] };
      expect(people.registrations).toEqual([]);
    });

    it('defuses spreadsheet formulas in the CSV', async () => {
      const ev = await openEvent();
      await register(ev.id, 'formula@test.dev', {
        name: '=HYPERLINK("https://evil.test","x")',
        answers: { phone: '+20 1', faculty: '@SUM(A1)', year: '-3' },
      }).expect(201);
      const csv = await http()
        .get(E(`/${ev.id}/registrations.csv`))
        .set(bearer(president))
        .expect(200);
      const row = csv.text.slice(1).trim().split('\r\n')[1];
      expect(row.startsWith(`"'=HYPERLINK(""https://evil.test"",""x"")"`)).toBe(
        true,
      );
      expect(row).toContain(",'@SUM(A1),'-3,");
      expect(row).toContain(",'+20 1,");
    });

    it('adds the two event permissions', async () => {
      const perms = (
        await http().get('/api/permissions').set(bearer(president)).expect(200)
      ).body as { key: string }[];
      expect(perms.map((p) => p.key)).toEqual(
        expect.arrayContaining(['events.manage', 'events.checkin']),
      );
      const pres = (await roles(president)).find(
        (r) => r.name === 'President',
      )!;
      expect(pres.permissions).toEqual(
        expect.arrayContaining(['events.manage', 'events.checkin']),
      );
    });
  });

  describe('committees', () => {
    type Committee = {
      id: string;
      name: string;
      track: 'technical' | 'non_technical';
      icon: string;
      description: string;
      tasks: string[];
      sortOrder: number;
    };
    type View = {
      seasons: { number: number; name: string }[];
      season: { number: number; name: string } | null;
      committees: Committee[];
      fallback: boolean;
    };
    const view = async (q = '') =>
      (await http().get(`/api/committees${q}`).expect(200)).body as View;

    it("seeds last season's 14 committees", async () => {
      const v = await view('?season=26');
      expect(v.committees).toHaveLength(14);
      expect(v.committees[0]).toMatchObject({
        name: 'AI & Data Science',
        track: 'technical',
        icon: 'brain',
      });
      expect(v.committees.map((c) => c.track)).toEqual([
        ...Array<string>(8).fill('technical'),
        ...Array<string>(6).fill('non_technical'),
      ]);
      expect(v.committees[0].tasks).toHaveLength(4);
    });

    it('falls back to the previous season while the current one is empty', async () => {
      const v = await view();
      expect(v.season?.number).toBe(26);
      expect(v.fallback).toBe(true);
      expect(v.seasons.map((s) => s.number)).toEqual([27, 26]);
      const now = await view('?season=27');
      expect(now.committees).toEqual([]);
      expect(now.fallback).toBe(false);
    });

    it('hides draft seasons', async () => {
      await http()
        .post('/api/admin/seasons')
        .set(bearer(president))
        .send({ number: 28 })
        .expect(201);
      await http().get('/api/committees?season=28').expect(404);
    });

    const A = (path: string) => `/api/admin${path}`;
    type AdminSeason = { id: string; number: number; status: string };
    type SeasonCommittees = {
      season: AdminSeason;
      committees: Committee[];
      previous: { id: string; number: number } | null;
      previousCommittees: Committee[];
    };
    const seasonsList = async (t = president) =>
      (await http().get(A('/committees/seasons')).set(bearer(t)).expect(200))
        .body as AdminSeason[];
    const seasonOf = async (n: number) =>
      (await seasonsList()).find((s) => s.number === n)!;
    const listOf = async (id: string) =>
      (
        await http()
          .get(A(`/seasons/${id}/committees`))
          .set(bearer(president))
          .expect(200)
      ).body as SeasonCommittees;
    const GAME = {
      name: 'Game Dev',
      track: 'technical',
      icon: 'gamepad',
      description: 'Make games.',
      tasks: ['Unity', 'Godot'],
    };

    it('requires committees.manage', async () => {
      const role = (
        await http()
          .post('/api/roles')
          .set(bearer(president))
          .send({ name: 'Viewer Only', permissions: ['members.view'] })
          .expect(201)
      ).body as { id: string };
      const viewer = await inviteAndJoin(president, 'viewer-c@test.dev', [
        role.id,
      ]);
      await http()
        .get(A('/committees/seasons'))
        .set(bearer(viewer))
        .expect(403);
      const s28 = await seasonOf(28);
      await http()
        .post(A(`/seasons/${s28.id}/committees`))
        .set(bearer(viewer))
        .send(GAME)
        .expect(403);
    });

    it("manages a season's committees", async () => {
      const s29 = (
        await http()
          .post(A('/seasons'))
          .set(bearer(president))
          .send({ number: 29 })
          .expect(201)
      ).body as AdminSeason;
      const game = (
        await http()
          .post(A(`/seasons/${s29.id}/committees`))
          .set(bearer(president))
          .send(GAME)
          .expect(201)
      ).body as Committee;
      const renamed = (
        await http()
          .patch(A(`/committees/${game.id}`))
          .set(bearer(president))
          .send({ name: 'Game Development' })
          .expect(200)
      ).body as Committee;
      expect(renamed).toMatchObject({
        name: 'Game Development',
        icon: 'gamepad',
      });
      const robotics = (
        await http()
          .post(A(`/seasons/${s29.id}/committees`))
          .set(bearer(president))
          .send({ ...GAME, name: 'Robotics', icon: 'cpu' })
          .expect(201)
      ).body as Committee;
      await http()
        .post(A(`/seasons/${s29.id}/committees`))
        .set(bearer(president))
        .send({ ...GAME, name: 'HR Team', track: 'non_technical' })
        .expect(201);
      const move = (id: string, direction: string) =>
        http()
          .post(A(`/committees/${id}/move`))
          .set(bearer(president))
          .send({ direction })
          .expect(200);
      await move(robotics.id, 'up');
      expect((await listOf(s29.id)).committees.map((c) => c.name)).toEqual([
        'Robotics',
        'Game Development',
        'HR Team',
      ]);
      await move(robotics.id, 'up');
      await move((await listOf(s29.id)).committees[1].id, 'down');
      expect((await listOf(s29.id)).committees.map((c) => c.name)).toEqual([
        'Robotics',
        'Game Development',
        'HR Team',
      ]);
      await http()
        .post(A(`/seasons/${s29.id}/committees`))
        .set(bearer(president))
        .send({ ...GAME, name: 'Rockets', icon: 'rocket' })
        .expect(400);
      await http()
        .post(A(`/seasons/${s29.id}/committees`))
        .set(bearer(president))
        .send({
          ...GAME,
          name: 'Too Busy',
          tasks: Array.from({ length: 13 }, (_, i) => `Task ${i}`),
        })
        .expect(400);
      const dup = await http()
        .post(A(`/seasons/${s29.id}/committees`))
        .set(bearer(president))
        .send({ ...GAME, name: 'game development' })
        .expect(409);
      expect((dup.body as { message: string }).message).toMatch(
        /already exists in Season 29/,
      );
      await http()
        .delete(A(`/committees/${robotics.id}`))
        .set(bearer(president))
        .expect(204);
      expect((await listOf(s29.id)).committees.map((c) => c.name)).toEqual([
        'Game Development',
        'HR Team',
      ]);
    });

    it('copies from an earlier season', async () => {
      const s29 = await seasonOf(29);
      const list = await listOf(s29.id);
      expect(list.previous?.number).toBe(28);
      const s26 = await seasonOf(26);
      const marketing = (await listOf(s26.id)).committees.find(
        (c) => c.name === 'Marketing',
      )!;
      const copy = (
        await http()
          .post(A(`/seasons/${s29.id}/committees/copy`))
          .set(bearer(president))
          .send({ committeeId: marketing.id, name: 'Marketing & Content' })
          .expect(201)
      ).body as Committee;
      expect(copy).toMatchObject({
        name: 'Marketing & Content',
        track: marketing.track,
        icon: marketing.icon,
        description: marketing.description,
        tasks: marketing.tasks,
      });
      await http()
        .post(A(`/seasons/${s29.id}/committees/copy`))
        .set(bearer(president))
        .send({ committeeId: marketing.id })
        .expect(201);
      await http()
        .post(A(`/seasons/${s29.id}/committees/copy`))
        .set(bearer(president))
        .send({ committeeId: marketing.id })
        .expect(409);
      // into an archived season, or from a later season: refused
      await http()
        .post(A(`/seasons/${s26.id}/committees/copy`))
        .set(bearer(president))
        .send({ committeeId: copy.id })
        .expect(400);
      const later = await http()
        .post(A(`/seasons/${(await seasonOf(28)).id}/committees/copy`))
        .set(bearer(president))
        .send({ committeeId: copy.id })
        .expect(400);
      expect((later.body as { message: string }).message).toMatch(
        /earlier season/,
      );
    });

    it('refuses edits to archived seasons', async () => {
      const s26 = await seasonOf(26);
      const first = (await listOf(s26.id)).committees[0];
      const r = await http()
        .patch(A(`/committees/${first.id}`))
        .set(bearer(president))
        .send({ name: 'Changed' })
        .expect(400);
      expect((r.body as { message: string }).message).toMatch(/archived/);
      await http()
        .delete(A(`/committees/${first.id}`))
        .set(bearer(president))
        .expect(400);
    });

    it('keeps a committee as it is when nothing is sent to change', async () => {
      const s29 = await seasonOf(29);
      const game = (await listOf(s29.id)).committees.find(
        (c) => c.name === 'Game Development',
      )!;
      const r = await http()
        .patch(A(`/committees/${game.id}`))
        .set(bearer(president))
        .send({})
        .expect(200);
      expect(r.body).toMatchObject({
        name: 'Game Development',
        icon: 'gamepad',
      });
    });

    it('refuses the same task twice in one committee', async () => {
      const s29 = await seasonOf(29);
      const r = await http()
        .post(A(`/seasons/${s29.id}/committees`))
        .set(bearer(president))
        .send({ ...GAME, name: 'Twice', tasks: ['Unity', 'unity '] })
        .expect(400);
      expect(JSON.stringify(r.body)).toMatch(/same task/i);
    });

    it('moves a committee to the end of its new type', async () => {
      const s29 = await seasonOf(29);
      const before = (await listOf(s29.id)).committees;
      const game = before.find((c) => c.name === 'Game Development')!;
      await http()
        .patch(A(`/committees/${game.id}`))
        .set(bearer(president))
        .send({ track: 'non_technical' })
        .expect(200);
      const after = (await listOf(s29.id)).committees.filter(
        (c) => c.track === 'non_technical',
      );
      expect(after[after.length - 1].name).toBe('Game Development');
    });

    it('refuses adding, copying and moving in archived seasons', async () => {
      const s26 = await seasonOf(26);
      const first = (await listOf(s26.id)).committees[1];
      await http()
        .post(A(`/seasons/${s26.id}/committees`))
        .set(bearer(president))
        .send({ ...GAME, name: 'Late Addition' })
        .expect(400);
      await http()
        .post(A(`/committees/${first.id}/move`))
        .set(bearer(president))
        .send({ direction: 'up' })
        .expect(400);
    });

    it('gives committees added at the same moment their own places', async () => {
      const s29 = await seasonOf(29);
      const s26 = await seasonOf(26);
      const from = (await listOf(s26.id)).committees.filter(
        (c) => c.track === 'technical',
      );
      await Promise.all(
        from.slice(1, 5).map((c) =>
          http()
            .post(A(`/seasons/${s29.id}/committees/copy`))
            .set(bearer(president))
            .send({ committeeId: c.id })
            .expect(201),
        ),
      );
      const tech = (await listOf(s29.id)).committees.filter(
        (c) => c.track === 'technical',
      );
      const orders = tech.map((c) => c.sortOrder);
      expect(new Set(orders).size).toBe(orders.length);
    });

    it('adds the committees permission', async () => {
      const perms = (
        await http().get('/api/permissions').set(bearer(president)).expect(200)
      ).body as { key: string }[];
      expect(perms.map((p) => p.key)).toContain('committees.manage');
    });
  });

  describe('points', () => {
    type Row = { userId: string; name: string; points: number; rank: number };
    type Award = {
      id: string;
      user: { id: string };
      points: number;
      reason: string;
      category: string | null;
      source: string;
      awardedBy: { id: string; name: string } | null;
      revokedAt: string | null;
      revokeReason: string | null;
    };
    type Category = {
      id: string;
      name: string;
      defaultPoints: number;
      active: boolean;
      systemKey: string | null;
    };
    const P = (path: string) => `/api/points${path}`;
    let giver = '';
    let m1 = '';
    let m2 = '';
    let m1Id = '';
    let m2Id = '';
    let giverId = '';

    const board = async (t = president) =>
      (await http().get(P('/leaderboard')).set(bearer(t)).expect(200)).body as {
        season: { number: number };
        rows: Row[];
      };
    const pointsOf = async (id: string) =>
      (await board()).rows.find((r) => r.userId === id)!;
    const categories = async () =>
      (await http().get(P('/categories')).set(bearer(president)).expect(200))
        .body as Category[];
    const give = (t: string, body: Record<string, unknown>) =>
      http().post(P('/awards')).set(bearer(t)).send(body);
    const awards = async () =>
      (
        (await http().get(P('/awards')).set(bearer(president)).expect(200))
          .body as { awards: Award[] }
      ).awards;

    beforeAll(async () => {
      const role = (
        await http()
          .post('/api/roles')
          .set(bearer(president))
          .send({ name: 'Point Giver', permissions: ['points.award'] })
          .expect(201)
      ).body as Role;
      giver = await inviteAndJoin(president, 'giver@test.dev', [role.id]);
      const member = await roleId(president, 'Member');
      m1 = await inviteAndJoin(president, 'p1@test.dev', [member]);
      m2 = await inviteAndJoin(president, 'p2@test.dev', [member]);
      giverId = (await me(giver)).id;
      m1Id = (await me(m1)).id;
      m2Id = (await me(m2)).id;
    });

    it('adds the permissions and seeds the categories', async () => {
      const perms = (
        await http().get('/api/permissions').set(bearer(president)).expect(200)
      ).body as { key: string }[];
      expect(perms.map((p) => p.key)).toEqual(
        expect.arrayContaining(['points.award', 'points.manage']),
      );
      const cats = await categories();
      expect(cats.map((c) => [c.name, c.defaultPoints])).toEqual([
        ['Task delivered', 10],
        ['Session / workshop given', 20],
        ['Event volunteering', 15],
        ['Extra effort', 5],
        ['Missed deadline', -5],
        ['Unexcused absence', -10],
        ['Event attendance', 5],
      ]);
      expect(cats[6].systemKey).toBe('event_attendance');
    });

    it('shows every member the current season, but only givers can give', async () => {
      const b = await board(m1);
      expect(b.season.number).toBe(27);
      expect(b.rows.find((r) => r.userId === m1Id)?.points).toBe(0);
      await give(m1, { userIds: [m2Id], points: 5, reason: 'x' }).expect(403);
      await http().get(P('/awards')).set(bearer(m1)).expect(403);
      await http().get(P('/people')).set(bearer(m1)).expect(403);
      await http().get(P('/leaderboard')).expect(401);
    });

    it('gives points to several people and ranks them', async () => {
      const task = (await categories())[0];
      expect(
        (
          await give(giver, {
            userIds: [m1Id, m2Id],
            categoryId: task.id,
            points: 10,
            reason: 'Delivered the landing page',
          }).expect(201)
        ).body,
      ).toEqual({ created: 2 });
      await give(president, {
        userIds: [m1Id],
        points: 5,
        reason: 'Helped at the booth',
      }).expect(201);
      const [one, two] = [await pointsOf(m1Id), await pointsOf(m2Id)];
      expect([one.points, two.points]).toEqual([15, 10]);
      expect(one.rank).toBeLessThan(two.rank);

      const mine = (await http().get(P('/me')).set(bearer(m1)).expect(200))
        .body as { total: number; rank: number; history: Award[] };
      expect(mine.total).toBe(15);
      expect(mine.rank).toBe(one.rank);
      expect(mine.history.map((h) => [h.points, h.category])).toEqual([
        [5, null],
        [10, 'Task delivered'],
      ]);
      expect(mine.history[1].awardedBy?.id).toBe(giverId);
    });

    it('refuses self-awards and saves nothing from an invalid batch', async () => {
      await give(giver, {
        userIds: [m1Id, giverId],
        points: 5,
        reason: 'me too',
      }).expect(403);
      await give(giver, {
        userIds: [m2Id, '11111111-1111-4111-8111-111111111111'],
        points: 5,
        reason: 'ghost',
      }).expect(400);
      expect((await pointsOf(m2Id)).points).toBe(10);
      for (const bad of [
        { userIds: [m2Id], points: 0, reason: 'zero' },
        { userIds: [m2Id], points: 101, reason: 'too many' },
        { userIds: [m2Id], points: 5, reason: '   ' },
        { userIds: [], points: 5, reason: 'nobody' },
      ]) {
        await give(giver, bad).expect(400);
      }
    });

    it('takes points away with a negative award', async () => {
      await give(president, {
        userIds: [m2Id],
        points: -3,
        reason: 'Missed the deadline',
      }).expect(201);
      expect((await pointsOf(m2Id)).points).toBe(7);
    });

    it('revokes with a reason and keeps the history', async () => {
      const list = await awards();
      const mineToM2 = list.find(
        (a) => a.user.id === m2Id && a.awardedBy?.id === giverId,
      )!;
      const presidents = list.find(
        (a) => a.user.id === m1Id && a.awardedBy?.id !== giverId,
      )!;
      const revoke = (t: string, id: string, reason = 'Entered by mistake') =>
        http()
          .post(P(`/awards/${id}/revoke`))
          .set(bearer(t))
          .send({ reason });

      await revoke(giver, presidents.id).expect(403);
      await revoke(giver, mineToM2.id, '').expect(400);
      await revoke(giver, mineToM2.id).expect(204);
      await revoke(giver, mineToM2.id).expect(409);
      expect((await pointsOf(m2Id)).points).toBe(-3);

      await revoke(president, presidents.id, 'Duplicate').expect(204);
      expect((await pointsOf(m1Id)).points).toBe(10);

      const after = (await awards()).find((a) => a.id === mineToM2.id)!;
      expect(after.revokedAt).toBeTruthy();
      expect(after.revokeReason).toBe('Entered by mistake');
      const mine = (await http().get(P('/me')).set(bearer(m2)).expect(200))
        .body as { total: number; history: Award[] };
      expect(mine.total).toBe(-3);
      expect(mine.history).toHaveLength(1);
    });

    describe('event attendance', () => {
      const E = (path = '') => `/api/admin/events${path}`;
      const openEvent = async (title: string) => {
        const ev = (
          await http()
            .post(E())
            .set(bearer(president))
            .send({
              title,
              category: 'Workshop',
              startsAt: new Date(Date.now() + 48 * 3600e3).toISOString(),
            })
            .expect(201)
        ).body as { id: string };
        await http()
          .patch(E(`/${ev.id}`))
          .set(bearer(president))
          .send({ published: true, venue: 'Hall A' })
          .expect(200);
        return ev.id;
      };
      const ticketFor = async (id: string, email: string) =>
        (
          (
            await http()
              .post(`/api/events/${id}/register`)
              .send({
                name: 'Student Name',
                email,
                answers: {
                  phone: '+20 100 000 0000',
                  faculty: 'CS',
                  year: '3',
                },
                website: '',
              })
              .expect(201)
          ).body as { ticketCode: string }
        ).ticketCode;
      const scan = async (id: string, code: string) =>
        (
          (
            await http()
              .post(E(`/${id}/checkin`))
              .set(bearer(president))
              .send({ code })
              .expect(200)
          ).body as { result: string }
        ).result;
      const attendance = async (title: string) =>
        (await awards()).filter(
          (a) => a.source === 'event' && a.reason === `Attended ${title}`,
        );

      it('gives attendance points once, only to people with an account', async () => {
        const id = await openEvent('Points Night');
        const before = (await pointsOf(m1Id)).points;
        const code = await ticketFor(id, 'P1@test.dev');
        const guest = await ticketFor(id, 'guest@test.dev');
        expect(await scan(id, code)).toBe('checked_in');
        expect(await scan(id, code)).toBe('already');
        expect(await scan(id, guest)).toBe('checked_in');
        expect((await pointsOf(m1Id)).points).toBe(before + 5);
        const got = (await awards()).filter(
          (a) => a.source === 'event' && a.reason === 'Attended Points Night',
        );
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({
          user: { id: m1Id },
          category: 'Event attendance',
          awardedBy: null,
        });
      });

      it('gives nothing while the attendance category is switched off', async () => {
        const cat = (await categories()).find(
          (c) => c.systemKey === 'event_attendance',
        )!;
        await http()
          .patch(P(`/categories/${cat.id}`))
          .set(bearer(president))
          .send({ active: false })
          .expect(200);
        const id = await openEvent('Quiet Night');
        const before = (await pointsOf(m2Id)).points;
        expect(await scan(id, await ticketFor(id, 'p2@test.dev'))).toBe(
          'checked_in',
        );
        expect((await pointsOf(m2Id)).points).toBe(before);
        expect(await attendance('Quiet Night')).toEqual([]);
        await http()
          .patch(P(`/categories/${cat.id}`))
          .set(bearer(president))
          .send({ active: true })
          .expect(200);
      });

      it('still checks people in when the points step fails', async () => {
        const id = await openEvent('Broken Night');
        const code = await ticketFor(id, 'p2@test.dev');
        const service: unknown = app.get(PointsService);
        const { db } = service as { db: { insert: () => unknown } };
        const spy = jest.spyOn(db, 'insert').mockImplementationOnce(() => {
          throw new Error('database down');
        });
        try {
          expect(await scan(id, code)).toBe('checked_in');
        } finally {
          spy.mockRestore();
        }
      });
    });

    describe('categories', () => {
      const C = (path = '') => P(`/categories${path}`);

      it('only managers change categories', async () => {
        await http()
          .post(C())
          .set(bearer(giver))
          .send({ name: 'Nope', defaultPoints: 1 })
          .expect(403);
        await http().get(C()).set(bearer(giver)).expect(200);
      });

      it('adds, renames, reorders, and refuses duplicates', async () => {
        const c = (
          await http()
            .post(C())
            .set(bearer(president))
            .send({ name: 'Hackathon win', defaultPoints: 30 })
            .expect(201)
        ).body as Category;
        expect((await categories()).at(-1)?.id).toBe(c.id);
        await http()
          .post(C())
          .set(bearer(president))
          .send({ name: 'HACKATHON WIN', defaultPoints: 30 })
          .expect(409);
        await http()
          .post(C(`/${c.id}/move`))
          .set(bearer(president))
          .send({ direction: 'up' })
          .expect(200);
        expect((await categories()).at(-2)?.id).toBe(c.id);
        await http()
          .patch(C(`/${c.id}`))
          .set(bearer(president))
          .send({ name: 'Hackathon winner', defaultPoints: 101 })
          .expect(400);
        await http()
          .delete(C(`/${c.id}`))
          .set(bearer(president))
          .expect(204);
      });

      it('keeps used and system categories, and refuses inactive ones', async () => {
        const cats = await categories();
        const task = cats.find((c) => c.name === 'Task delivered')!;
        const system = cats.find((c) => c.systemKey)!;
        await http()
          .delete(C(`/${task.id}`))
          .set(bearer(president))
          .expect(409);
        await http()
          .delete(C(`/${system.id}`))
          .set(bearer(president))
          .expect(400);
        await http()
          .patch(C(`/${task.id}`))
          .set(bearer(president))
          .send({ active: false })
          .expect(200);
        await give(giver, {
          userIds: [m1Id],
          categoryId: task.id,
          points: 10,
          reason: 'old category',
        }).expect(400);
        await http()
          .patch(C(`/${task.id}`))
          .set(bearer(president))
          .send({ active: true })
          .expect(200);
      });
    });
  });
  describe('path test', () => {
    type Points = { committeeId: string; points: number };
    type Question = {
      id: string;
      text: string;
      answers: { id: string; text: string; points: Points[] }[];
    };
    type Committee = { id: string; name: string; track: string };
    type AdminTest = {
      published: boolean;
      intro: string;
      questions: Question[];
      updatedAt: string;
    };
    type AdminView = {
      season: { id: string; number: number; name: string; status: string };
      committees: Committee[];
      previous: { id: string; number: number; hasTest: boolean } | null;
      test: AdminTest | null;
      usage: {
        finished: number;
        top: { committeeId: string | null; name: string; count: number }[];
      };
    };
    const A = (path: string) => `/api/admin${path}`;
    const seasonId = async (n: number) =>
      (
        (
          await http()
            .get(A('/path-tests/seasons'))
            .set(bearer(president))
            .expect(200)
        ).body as { id: string; number: number }[]
      ).find((s) => s.number === n)!.id;
    const adminView = async (n: number) =>
      (
        await http()
          .get(A(`/seasons/${await seasonId(n)}/path-test`))
          .set(bearer(president))
          .expect(200)
      ).body as AdminView;

    it('seeds the path test into Season 26 and publishes it', async () => {
      const v = await adminView(26);
      const t = v.test!;
      expect(t.published).toBe(true);
      expect(t.intro).toMatch(/^Answer 14 quick questions/);
      expect(t.questions).toHaveLength(14);
      expect(t.questions[0].text).toBe('Which side of MSP pulls you in more?');
      const technical = v.committees
        .filter((c) => c.track === 'technical')
        .map((c) => c.id)
        .sort();
      expect(
        t.questions[0].answers[0].points.map((p) => p.committeeId).sort(),
      ).toEqual(technical);
      expect(
        t.questions[0].answers[0].points.every((p) => p.points === 1),
      ).toBe(true);
      expect(t.questions[0].answers[2].points).toEqual([]);
      expect(t.questions.map((q) => q.answers.length)).toEqual([
        3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
      ]);
      const ids = new Set(v.committees.map((c) => c.id));
      const used = t.questions.flatMap((q) =>
        q.answers.flatMap((a) => a.points.map((p) => p.committeeId)),
      );
      expect(used.every((id) => ids.has(id))).toBe(true);
      // Every one of the 14 committees can be suggested.
      expect(new Set(used).size).toBe(14);
      expect((await me(president)).permissions).toContain('pathtest.manage');
    });

    type PublicTest = {
      season: { number: number; name: string };
      version: string;
      intro: string;
      questions: {
        id: string;
        text: string;
        answers: { id: string; text: string }[];
      }[];
    };
    type Result = {
      committee: {
        id: string;
        name: string;
        icon: string;
        track: string;
        description: string;
      };
      percent: number;
      score: number;
    };
    const publicTest = async () =>
      (await http().get('/api/path-test').expect(200)).body as PublicTest;
    const firstAnswers = (t: PublicTest) =>
      Object.fromEntries(t.questions.map((q) => [q.id, q.answers[0].id]));
    const submit = (body: object) =>
      http().post('/api/path-test/result').send(body);

    it('serves the published test without points', async () => {
      const t = await publicTest();
      expect(t.season.number).toBe(26);
      expect(t.questions).toHaveLength(14);
      expect(typeof t.version).toBe('string');
      expect(JSON.stringify(t)).not.toContain('points');
      expect(JSON.stringify(t)).not.toContain('committeeId');
    });

    it('ranks the committees for a finished test', async () => {
      const t = await publicTest();
      const v26 = await adminView(26).catch(() => null);
      for (let i = 0; i < 2; i++) {
        const res = await submit({
          season: t.season.number,
          version: t.version,
          answers: firstAnswers(t),
        }).expect(200);
        const results = (res.body as { results: Result[] }).results;
        expect(results.length).toBeGreaterThan(0);
        const pct = results.map((r) => r.percent);
        expect([...pct].sort((a, b) => b - a)).toEqual(pct);
        expect(pct.every((p) => p >= 0 && p <= 100)).toBe(true);
        expect(results[0].committee.name).toEqual(expect.any(String));
        expect(results[0].committee).toHaveProperty('icon');
        if (v26) {
          expect(v26.committees.map((c) => c.id)).toContain(
            results[0].committee.id,
          );
        }
      }
    });

    it('needs every question answered with one of its own answers', async () => {
      const t = await publicTest();
      const answers = firstAnswers(t);
      const missing = { ...answers };
      delete missing[t.questions[3].id];
      const res = await submit({
        season: t.season.number,
        version: t.version,
        answers: missing,
      }).expect(400);
      expect(JSON.stringify(res.body)).toMatch(/answer every question/);
      await submit({
        season: t.season.number,
        version: t.version,
        answers: {
          ...answers,
          [t.questions[0].id]: t.questions[1].answers[0].id,
        },
      }).expect(400);
      await submit({
        season: t.season.number,
        version: t.version,
        answers: { ...answers, 'not-a-question': t.questions[1].answers[0].id },
      }).expect(400);
    });

    it('asks to retake when the test changed meanwhile', async () => {
      const t = await publicTest();
      const stale = await submit({
        season: t.season.number,
        version: '2020-01-01T00:00:00.000Z',
        answers: firstAnswers(t),
      }).expect(409);
      expect(JSON.stringify(stale.body)).toMatch(/just updated/);
      await submit({
        season: 99,
        version: t.version,
        answers: firstAnswers(t),
      }).expect(409);
    });

    describe('managing', () => {
      const path = async (n: number, rest = '') =>
        A(`/seasons/${await seasonId(n)}/path-test${rest}`);
      const save = async (n: number, body: object, t = president) =>
        http()
          .put(await path(n))
          .set(bearer(t))
          .send(body);
      const publish = async (n: number, published: boolean) =>
        http()
          .post(await path(n, '/publish'))
          .set(bearer(president))
          .send({ published });
      const uuid = () => crypto.randomUUID();
      /** A valid test of `count` questions pointing at the given committees. */
      const build = (count: number, committeeIds: string[]) => ({
        intro: 'Hi',
        questions: Array.from({ length: count }, (_, i) => ({
          id: uuid(),
          text: `Question ${i + 1}`,
          answers: committeeIds.slice(0, 2).map((cid, j) => ({
            id: uuid(),
            text: `Answer ${j + 1}`,
            points: [{ committeeId: cid, points: 2 }],
          })),
        })),
      });
      const addCommittee = async (n: number, name: string) =>
        http()
          .post(A(`/seasons/${await seasonId(n)}/committees`))
          .set(bearer(president))
          .send({
            name,
            track: 'technical',
            icon: 'cpu',
            description: '',
            tasks: [],
          })
          .expect(201);

      it('requires pathtest.manage', async () => {
        const viewer = await inviteAndJoin(president, 'viewer-pt@test.dev', []);
        await http()
          .get(A('/path-tests/seasons'))
          .set(bearer(viewer))
          .expect(403);
        expect((await save(26, build(3, []), viewer)).status).toBe(403);
        await http().get(A('/path-tests/seasons')).expect(401);
      });

      it('counts finished tests anonymously', async () => {
        const v = await adminView(26);
        expect(v.usage.finished).toBeGreaterThanOrEqual(2);
        expect(v.usage.top[0].count).toBeGreaterThanOrEqual(1);
        expect(v.usage.top[0].name).toEqual(expect.any(String));
      });

      it('keeps archived seasons read-only', async () => {
        const v = await adminView(26);
        const ids = v.committees.map((c) => c.id);
        for (const res of [
          await save(26, build(3, ids)),
          await publish(26, false),
          await http()
            .post(await path(26, '/copy'))
            .set(bearer(president)),
        ]) {
          expect(res.status).toBe(400);
          expect(JSON.stringify(res.body)).toMatch(/archived/);
        }
      });

      it('copies the previous season, re-linking points by name', async () => {
        let v27 = await adminView(27);
        expect(v27.test).toBeNull();
        expect(v27.previous).toMatchObject({ number: 26, hasTest: true });
        if (!v27.committees.some((c) => c.name === 'Back End')) {
          await addCommittee(27, 'Back End');
        }
        await addCommittee(27, 'Robotics');
        v27 = await adminView(27);
        const v26 = await adminView(26);
        const have = new Set(v27.committees.map((c) => c.name.toLowerCase()));
        const missing = v26.committees
          .map((c) => c.name)
          .filter((n) => !have.has(n.toLowerCase()))
          .sort();
        const res = await http()
          .post(await path(27, '/copy'))
          .set(bearer(president))
          .expect(201);
        const { test, dropped } = res.body as {
          test: AdminTest;
          dropped: string[];
        };
        expect(dropped).toEqual(missing);
        expect(test.published).toBe(false);
        expect(test.questions).toHaveLength(14);
        const ids27 = new Set(v27.committees.map((c) => c.id));
        const used = test.questions.flatMap((q) =>
          q.answers.flatMap((a) => a.points.map((p) => p.committeeId)),
        );
        expect(used.length).toBeGreaterThan(0);
        expect(used.every((id) => ids27.has(id))).toBe(true);
        const backEnd = v27.committees.find((c) => c.name === 'Back End')!;
        expect(used).toContain(backEnd.id);
        // New ids, not the Season 26 ones.
        expect(test.questions[0].id).not.toBe(v26.test!.questions[0].id);
        // The copy (whose Q1 answer gives points to every technical
        // committee) can be saved back unchanged from the editor.
        const resave = await save(27, {
          intro: test.intro,
          questions: test.questions,
        });
        expect(resave.status).toBe(200);
        await http()
          .post(await path(27, '/copy'))
          .set(bearer(president))
          .expect(409);
      });

      it('validates a saved test', async () => {
        const v27 = await adminView(27);
        const ids = v27.committees.map((c) => c.id);
        const v26 = await adminView(26);
        const ok = build(3, ids);
        const bad = async (body: object, msg?: RegExp) => {
          const res = await save(27, body);
          expect(res.status).toBe(400);
          if (msg) expect(JSON.stringify(res.body)).toMatch(msg);
        };
        await bad({ intro: '', questions: [] });
        const one = structuredClone(ok);
        one.questions[0].answers = one.questions[0].answers.slice(0, 1);
        await bad(one);
        const six = structuredClone(ok);
        six.questions[0].answers[0].points[0].points = 6;
        await bad(six);
        const twice = structuredClone(ok);
        twice.questions[0].answers[0].points.push({
          committeeId: ids[0],
          points: 1,
        });
        await bad(twice);
        const foreign = structuredClone(ok);
        foreign.questions[0].answers[0].points[0].committeeId =
          v26.committees[0].id;
        await bad(foreign, /isn't part of/);
        const dup = structuredClone(ok);
        dup.questions[1].answers[0].id = dup.questions[0].answers[0].id;
        await bad(dup);
        await bad({ ...ok, intro: 'x'.repeat(501) });
      });

      it('publishes a saved test and serves it instead of the fallback', async () => {
        const v27 = await adminView(27);
        const ids = v27.committees.map((c) => c.id);
        expect((await save(27, build(2, ids))).status).toBe(200);
        const few = await publish(27, true);
        expect(few.status).toBe(400);
        expect(JSON.stringify(few.body)).toMatch(/at least 3/);
        expect((await save(27, build(3, ids))).status).toBe(200);
        const pub = await publish(27, true);
        expect(pub.status).toBe(200);
        expect((pub.body as AdminTest).published).toBe(true);
        const t = await publicTest();
        expect(t.season.number).toBe(27);
        expect(t.questions).toHaveLength(3);
        // Saving keeps it published and changes its version.
        const savedRes = await save(27, build(3, ids));
        expect(savedRes.status).toBe(200);
        const saved = savedRes.body as AdminTest;
        expect(saved.published).toBe(true);
        const fresh = await publicTest();
        expect(fresh.version).not.toBe(t.version);
        await submit({
          season: 27,
          version: t.version,
          answers: firstAnswers(fresh),
        }).expect(409);
      });

      it('previews without counting', async () => {
        const before = (await adminView(27)).usage.finished;
        const t = await publicTest();
        const res = await http()
          .post(await path(27, '/preview'))
          .set(bearer(president))
          .send({ answers: firstAnswers(t) })
          .expect(200);
        expect((res.body as { results: Result[] }).results.length).toBe(2);
        expect((await adminView(27)).usage.finished).toBe(before);
      });

      it('never serves a draft season', async () => {
        expect((await publish(27, false)).status).toBe(200);
        expect((await publicTest()).season.number).toBe(26);
        const v29 = await adminView(29);
        expect(v29.season.status).toBe('draft');
        const ids = v29.committees.map((c) => c.id);
        expect(ids.length).toBeGreaterThan(0);
        expect((await save(29, build(3, [ids[0], ids[0]]))).status).toBe(200);
        expect((await publish(29, true)).status).toBe(200);
        expect((await publicTest()).season.number).toBe(26);
      });
    });
  });
  describe('interviews', () => {
    type Leader = { userId: string; name: string; role: 'head' | 'vice' };
    type ICommittee = { id: string; name: string; leaders: Leader[] };
    type ISeason = { id: string; number: number; status: string };
    const A = (path: string) => `/api/admin${path}`;
    const iseasons = async () =>
      (
        await http()
          .get(A('/committees/seasons'))
          .set(bearer(president))
          .expect(200)
      ).body as ISeason[];
    const iseason = async (n: number) =>
      (await iseasons()).find((s) => s.number === n)!;
    const icommittees = async (seasonId: string) =>
      (
        (
          await http()
            .get(A(`/seasons/${seasonId}/committees`))
            .set(bearer(president))
            .expect(200)
        ).body as { committees: ICommittee[] }
      ).committees;
    /** Season 27's committees, creating two if it has none. */
    const ensureCommittees = async () => {
      const s27 = await iseason(27);
      let list = await icommittees(s27.id);
      for (const name of ['Back End', 'DevOps & Cloud']) {
        if (!list.some((c) => c.name === name)) {
          await http()
            .post(A(`/seasons/${s27.id}/committees`))
            .set(bearer(president))
            .send({
              name,
              track: 'technical',
              icon: 'cpu',
              description: '',
              tasks: [],
            })
            .expect(201);
        }
      }
      list = await icommittees(s27.id);
      return {
        season: s27,
        backEnd: list.find((c) => c.name === 'Back End')!,
        devOps: list.find((c) => c.name === 'DevOps & Cloud')!,
      };
    };
    let leaderToken = '';
    let leaderId = '';
    let presidentId = '';

    describe('leaders', () => {
      const setLeaders = (id: string, body: object, t = president) =>
        http()
          .put(A(`/committees/${id}/leaders`))
          .set(bearer(t))
          .send(body);

      it('gives the President the interviews permission', async () => {
        const m = await me(president);
        presidentId = m.id;
        expect(m.permissions).toContain('interviews.manage');
      });

      it("sets a committee's head and vice-heads", async () => {
        const { backEnd } = await ensureCommittees();
        leaderToken = await inviteAndJoin(president, 'lead-be@test.dev', []);
        leaderId = (await me(leaderToken)).id;
        const people = (
          await http()
            .get(A('/committees/people'))
            .set(bearer(president))
            .expect(200)
        ).body as { id: string; name: string }[];
        expect(people.map((p) => p.id)).toEqual(
          expect.arrayContaining([presidentId, leaderId]),
        );
        const res = await setLeaders(backEnd.id, {
          headId: presidentId,
          viceIds: [leaderId],
        }).expect(200);
        expect((res.body as Leader[]).map((l) => [l.userId, l.role])).toEqual([
          [presidentId, 'head'],
          [leaderId, 'vice'],
        ]);
        const again = await ensureCommittees();
        expect(again.backEnd.leaders.map((l) => l.role)).toEqual([
          'head',
          'vice',
        ]);
      });

      it('refuses a head who is also a vice, or an unknown person', async () => {
        const { backEnd } = await ensureCommittees();
        await setLeaders(backEnd.id, {
          headId: leaderId,
          viceIds: [leaderId],
        }).expect(400);
        await setLeaders(backEnd.id, {
          headId: null,
          viceIds: ['00000000-0000-4000-8000-0000000000aa'],
        }).expect(400);
      });

      it("keeps archived seasons' leaders read-only", async () => {
        const s26 = await iseason(26);
        const c = (await icommittees(s26.id))[0];
        await setLeaders(c.id, { headId: null, viceIds: [] }).expect(400);
      });

      it('requires committees.manage', async () => {
        const { backEnd } = await ensureCommittees();
        await setLeaders(
          backEnd.id,
          { headId: null, viceIds: [] },
          leaderToken,
        ).expect(403);
        await http()
          .get(A('/committees/people'))
          .set(bearer(leaderToken))
          .expect(403);
      });
    });

    /** How emails write a time, e.g. "Tuesday 8 December 2026 at 10:00 am". */
    const cairoTime = (iso: string) => formatCairo(new Date(iso));
    /** The Cairo calendar day `n` days from now, as YYYY-MM-DD. */
    const dayIn = (n: number) =>
      cairoDate(new Date(Date.now() + n * 24 * 3600 * 1000));
    const EV = (path = '') => `/api/admin/events${path}`;
    /** A published Recruitment event running from `from` to `to` days ahead. */
    const recruitmentEvent = async (
      from: number,
      to: number,
      extra: Record<string, unknown> = {},
    ) => {
      const ev = (
        await http()
          .post(EV())
          .set(bearer(president))
          .send({
            title: `Recruitment ${from}-${to}`,
            category: 'Recruitment',
            startsAt: cairoLocalToUtc(dayIn(from), '09:00').toISOString(),
            ...extra,
          })
          .expect(201)
      ).body as { id: string };
      await http()
        .patch(EV(`/${ev.id}`))
        .set(bearer(president))
        .send({
          published: true,
          venue: 'Hall A',
          endsAt: cairoLocalToUtc(dayIn(to), '18:00').toISOString(),
        })
        .expect(200);
      return ev.id;
    };
    type ScheduleView = {
      schedule: {
        seasonId: string;
        days: string[];
        dayStart: string;
        dayEnd: string;
        slotMinutes: number;
        panels: Record<string, number>;
        open: boolean;
      } | null;
      seasons: { id: string; number: number }[];
      defaultSeasonId: string;
      committees: { id: string; name: string }[];
      blocks: { committeeId: string | null; startsAt: string }[];
    };
    const scheduleOf = async (eventId: string, t = president) =>
      (
        await http()
          .get(EV(`/${eventId}/interview-schedule`))
          .set(bearer(t))
          .expect(200)
      ).body as ScheduleView;
    const saveSchedule = (eventId: string, body: object, t = president) =>
      http()
        .put(EV(`/${eventId}/interview-schedule`))
        .set(bearer(t))
        .send(body);
    let eventId = '';
    let backEndId = '';
    let devOpsId = '';
    let seasonId = '';
    const baseSchedule = () => ({
      seasonId,
      days: [dayIn(10), dayIn(11)],
      dayStart: '10:00',
      dayEnd: '12:00',
      slotMinutes: 20,
      panels: { [backEndId]: 2 },
      open: true,
    });
    /** Slot start `i` (0-based) of the first interview day, as ISO. */
    const slot = (i: number, day = 10) =>
      new Date(
        cairoLocalToUtc(dayIn(day), '10:00').getTime() + i * 20 * 60_000,
      ).toISOString();

    describe('schedule', () => {
      it('is only for Recruitment events', async () => {
        const other = (
          await http()
            .post(EV())
            .set(bearer(president))
            .send({
              title: 'Workshop',
              category: 'Workshop',
              startsAt: cairoLocalToUtc(dayIn(10), '09:00').toISOString(),
            })
            .expect(201)
        ).body as { id: string };
        const c = await ensureCommittees();
        const res = await saveSchedule(other.id, {
          seasonId: c.season.id,
          days: [dayIn(10)],
          dayStart: '10:00',
          dayEnd: '12:00',
          slotMinutes: 20,
          panels: {},
          open: true,
        });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(/Recruitment category/);
      });

      it('defaults to the current season and saves a schedule', async () => {
        const c = await ensureCommittees();
        backEndId = c.backEnd.id;
        devOpsId = c.devOps.id;
        eventId = await recruitmentEvent(10, 12);
        const before = await scheduleOf(eventId);
        expect(before.schedule).toBeNull();
        expect(before.defaultSeasonId).toBe(c.season.id);
        seasonId = before.defaultSeasonId;
        const res = await saveSchedule(eventId, baseSchedule());
        expect(res.status).toBe(200);
        const after = await scheduleOf(eventId);
        expect(after.schedule).toMatchObject({
          days: [dayIn(10), dayIn(11)],
          slotMinutes: 20,
          panels: { [backEndId]: 2 },
          open: true,
        });
        expect(after.committees.map((x) => x.id)).toEqual(
          expect.arrayContaining([backEndId, devOpsId]),
        );
      });

      it('checks days and hours', async () => {
        const outside = await saveSchedule(eventId, {
          ...baseSchedule(),
          days: [dayIn(13)],
        });
        expect(outside.status).toBe(400);
        expect(JSON.stringify(outside.body)).toMatch(
          /between the event's start and end dates/,
        );
        const backwards = await saveSchedule(eventId, {
          ...baseSchedule(),
          dayStart: '12:00',
          dayEnd: '10:00',
        });
        expect(backwards.status).toBe(400);
        const panels = await saveSchedule(eventId, {
          ...baseSchedule(),
          panels: { [backEndId]: 11 },
        });
        expect(panels.status).toBe(400);
      });

      it('blocks and unblocks slots', async () => {
        const block = (body: object) =>
          http()
            .post(EV(`/${eventId}/interview-blocks`))
            .set(bearer(president))
            .send(body);
        await block({ committeeId: devOpsId, startsAt: slot(5) }).expect(201);
        await block({ committeeId: null, startsAt: slot(4) }).expect(201);
        await block({ committeeId: devOpsId, startsAt: slot(0, 13) }).expect(
          400,
        );
        let v = await scheduleOf(eventId);
        expect(v.blocks).toEqual(
          expect.arrayContaining([
            { committeeId: devOpsId, startsAt: slot(5) },
            { committeeId: null, startsAt: slot(4) },
          ]),
        );
        await http()
          .delete(EV(`/${eventId}/interview-blocks`))
          .set(bearer(president))
          .send({ committeeId: null, startsAt: slot(4) })
          .expect(204);
        v = await scheduleOf(eventId);
        expect(v.blocks).toEqual([
          { committeeId: devOpsId, startsAt: slot(5) },
        ]);
      });

      it('requires interviews.manage', async () => {
        await http()
          .get(EV(`/${eventId}/interview-schedule`))
          .set(bearer(leaderToken))
          .expect(403);
        expect(
          (await saveSchedule(eventId, baseSchedule(), leaderToken)).status,
        ).toBe(403);
      });
    });

    type Slots = {
      open: boolean;
      reason?: string;
      committees: { id: string; name: string }[];
      free: Record<string, string[]>;
      held: { committeeId: string; startsAt: string; expiresAt: string }[];
    };
    const tokenA = 'a'.repeat(40);
    const tokenB = 'b'.repeat(40);
    const tokenC = 'c'.repeat(40);
    const slotsFor = async (id: string, token?: string) =>
      (
        await http()
          .get(
            `/api/events/${id}/interview-slots${token ? `?token=${token}` : ''}`,
          )
          .expect(200)
      ).body as Slots;
    const hold = (id: string, committeeId: string, token: string, at: string) =>
      http()
        .put(`/api/events/${id}/interview-holds/${committeeId}`)
        .send({ token, startsAt: at });
    /** Direct DB access (as the points block does) to expire holds. */
    const idb = () => {
      const service: unknown = app.get(InterviewsService);
      return (service as { db: Database }).db;
    };

    describe('holds', () => {
      it('lists free slots per committee', async () => {
        const v = await slotsFor(eventId);
        expect(v.open).toBe(true);
        expect(v.free[devOpsId]).toContain(slot(0));
        // Blocked for DevOps only.
        expect(v.free[devOpsId]).not.toContain(slot(5));
        expect(v.free[backEndId]).toContain(slot(5));
        const other = await recruitmentEvent(20, 20);
        const closed = await slotsFor(other);
        expect(closed.open).toBe(false);
        expect(closed.reason).toMatch(/isn't open yet/);
      });

      it('holds a place for one browser only', async () => {
        await hold(eventId, devOpsId, tokenA, slot(0)).expect(200);
        const taken = await hold(eventId, devOpsId, tokenB, slot(0));
        expect(taken.status).toBe(409);
        expect(JSON.stringify(taken.body)).toMatch(/just taken/);
        expect((await slotsFor(eventId, tokenB)).free[devOpsId]).not.toContain(
          slot(0),
        );
        const mine = await slotsFor(eventId, tokenA);
        expect(mine.free[devOpsId]).toContain(slot(0));
        expect(mine.held).toEqual([
          expect.objectContaining({ committeeId: devOpsId, startsAt: slot(0) }),
        ]);
      });

      it('releases the old place when re-picking', async () => {
        await hold(eventId, devOpsId, tokenA, slot(1)).expect(200);
        await hold(eventId, devOpsId, tokenB, slot(0)).expect(200);
        await http()
          .delete(
            `/api/events/${eventId}/interview-holds/${devOpsId}?token=${tokenB}`,
          )
          .expect(204);
        await hold(eventId, devOpsId, tokenC, slot(0)).expect(200);
        await http()
          .delete(
            `/api/events/${eventId}/interview-holds/${devOpsId}?token=${tokenC}`,
          )
          .expect(204);
      });

      it('frees a place when its hold expires', async () => {
        await idb()
          .update(interviewHolds)
          .set({ expiresAt: new Date(Date.now() - 1000) });
        await hold(eventId, devOpsId, tokenB, slot(1)).expect(200);
        await http()
          .delete(
            `/api/events/${eventId}/interview-holds/${devOpsId}?token=${tokenB}`,
          )
          .expect(204);
      });

      it('counts holds against parallel panels', async () => {
        await hold(eventId, backEndId, tokenA, slot(2)).expect(200);
        await hold(eventId, backEndId, tokenB, slot(2)).expect(200);
        expect((await hold(eventId, backEndId, tokenC, slot(2))).status).toBe(
          409,
        );
        for (const t of [tokenA, tokenB]) {
          await http()
            .delete(
              `/api/events/${eventId}/interview-holds/${backEndId}?token=${t}`,
            )
            .expect(204);
        }
      });

      it('keeps one place per browser across committees', async () => {
        const token = 'one-place-token-'.padEnd(40, 'p');
        await hold(eventId, devOpsId, token, slot(3)).expect(200);
        await hold(eventId, backEndId, token, slot(4)).expect(200);
        const mine = await slotsFor(eventId, token);
        expect(mine.held).toEqual([
          expect.objectContaining({
            committeeId: backEndId,
            startsAt: slot(4),
          }),
        ]);
        // A refused pick leaves the place it already holds.
        await hold(eventId, devOpsId, token, slot(5)).expect(400); // blocked
        expect((await slotsFor(eventId, token)).held).toHaveLength(1);
        await http()
          .delete(
            `/api/events/${eventId}/interview-holds/${backEndId}?token=${token}`,
          )
          .expect(204);
      });

      it('caps how many places one network can hold', async () => {
        const svc = app.get(InterviewsService);
        const usual = svc.maxHoldsPerNetwork;
        const count = async () =>
          (
            await idb()
              .select()
              .from(interviewHolds)
              .where(eq(interviewHolds.eventId, eventId))
          ).length;
        const already = await count();
        svc.maxHoldsPerNetwork = already + 2;
        const tokens = ['x', 'y', 'z'].map((c) =>
          `cap-token-${c}-`.padEnd(40, c),
        );
        try {
          await hold(eventId, backEndId, tokens[0], slot(3)).expect(200);
          await hold(eventId, backEndId, tokens[1], slot(4)).expect(200);
          const refused = await hold(eventId, backEndId, tokens[2], slot(2));
          expect(refused.status).toBe(429);
          expect(JSON.stringify(refused.body)).toMatch(/still register/);
          expect(await count()).toBe(already + 2);
          // Someone who already holds a place can still change it.
          await hold(eventId, backEndId, tokens[1], slot(2)).expect(200);
          expect(await count()).toBe(already + 2);
        } finally {
          svc.maxHoldsPerNetwork = usual;
          for (const t of tokens) {
            await http()
              .delete(
                `/api/events/${eventId}/interview-holds/${backEndId}?token=${t}`,
              )
              .expect(204);
          }
        }
      });

      it('refuses bad tokens and unbookable times', async () => {
        await hold(eventId, devOpsId, 'short', slot(2)).expect(400);
        await hold(eventId, devOpsId, tokenA, slot(5)).expect(400); // blocked
        await hold(eventId, devOpsId, tokenA, slot(0, 13)).expect(400);
      });
    });

    type Brief = { committeeId: string; committee: string; startsAt: string };
    type RegResult = {
      ticketCode: string;
      status: string;
      interviews?: {
        booked: Brief[];
        lost: { committeeId: string; startsAt: string; reason: string }[];
      };
    };
    const candidate = (
      id: string,
      email: string,
      interviews?: { committeeId: string; startsAt: string }[],
      holdToken?: string,
    ) =>
      http()
        .post(`/api/events/${id}/register`)
        .send({
          name: 'Candidate Person',
          email,
          answers: { phone: '+20 100', faculty: 'CS', year: '2' },
          website: '',
          ...(interviews ? { interviews } : {}),
          ...(holdToken ? { holdToken } : {}),
        });
    const mailsTo = (to: string) => outbox.filter((m) => m.to === to);
    let cand1Code = '';
    let lateCode = '';

    describe('registering with interviews', () => {
      it('registers and books in one step, with one email', async () => {
        const res = await candidate(
          eventId,
          'cand1@test.dev',
          [{ committeeId: backEndId, startsAt: slot(0) }],
          tokenA,
        ).expect(201);
        const body = res.body as RegResult;
        cand1Code = body.ticketCode;
        expect(body.status).toBe('confirmed');
        expect(body.interviews!.lost).toEqual([]);
        expect(
          body.interviews!.booked.map((b) => [b.committeeId, b.startsAt]),
        ).toEqual([[backEndId, slot(0)]]);
        const mails = mailsTo('cand1@test.dev');
        expect(mails).toHaveLength(1);
        expect(mails[0].html).toContain('Back End');
        // The email gives the interview time, not the event's start time.
        const interviewAt = cairoTime(slot(0));
        const eventStart = cairoTime(
          cairoLocalToUtc(dayIn(10), '09:00').toISOString(),
        );
        expect(mails[0].html).toMatch(/Your interview:/);
        expect(mails[0].html).toContain(interviewAt);
        expect(mails[0].html).not.toContain(eventStart);
        expect(mails[0].text).toContain(interviewAt);
        expect(mails[0].text).not.toContain(eventStart);
        expect(mails[0].html).toContain(`/tickets/${cand1Code}/interviews`);
      });

      it('exports Track and Interview columns in CSV for recruitment events', async () => {
        const res = await http()
          .get(EV(`/${eventId}/registrations.csv`))
          .set(bearer(president))
          .expect(200);
        const [header, row] = res.text.slice(1).trim().split('\r\n');
        expect(header).toBe(
          'Name,Email,Phone,Faculty,Academic year,Track,Interview,Status,Registered at,Checked in at',
        );
        expect(row).toContain('cand1@test.dev');
        expect(row).toContain('Back End');
        expect(row).toContain(`${dayIn(10)} 10:00`);
      });

      it('needs at least one interview while booking is open', async () => {
        const res = await candidate(eventId, 'nopick@test.dev', []);
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(
          /Pick at least one committee and a time/,
        );
        expect((await candidate(eventId, 'nopick@test.dev')).status).toBe(400);
      });

      it('keeps the registration when one pick was lost', async () => {
        await hold(eventId, devOpsId, tokenB, slot(2)).expect(200);
        const res = await candidate(
          eventId,
          'cand2@test.dev',
          [{ committeeId: devOpsId, startsAt: slot(2) }],
          tokenC,
        ).expect(201);
        const body = res.body as RegResult;
        expect(body.interviews!.lost).toEqual([
          { committeeId: devOpsId, startsAt: slot(2), reason: 'taken' },
        ]);
        expect(body.interviews!.booked).toEqual([]);
        // Registered anyway; they pick another time from their ticket.
        await http()
          .put(`/api/tickets/${body.ticketCode}/interviews/${backEndId}`)
          .send({ startsAt: slot(3) })
          .expect(200);
        // The browser holding the place still gets it.
        const held = await candidate(
          eventId,
          'cand3@test.dev',
          [{ committeeId: devOpsId, startsAt: slot(2) }],
          tokenB,
        ).expect(201);
        expect((held.body as RegResult).interviews!.booked).toHaveLength(1);
      });

      it('allows one committee only', async () => {
        const res = await candidate(eventId, 'cand4@test.dev', [
          { committeeId: backEndId, startsAt: slot(0, 11) },
          { committeeId: devOpsId, startsAt: slot(1, 11) },
        ]);
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(/one committee/);
        const ok = await candidate(eventId, 'cand4@test.dev', [
          { committeeId: backEndId, startsAt: slot(0, 11) },
        ]).expect(201);
        expect((ok.body as RegResult).interviews!.booked).toHaveLength(1);
      });

      it('books nothing for someone going on the waiting list', async () => {
        const full = await recruitmentEvent(10, 10);
        await http()
          .patch(EV(`/${full}`))
          .set(bearer(president))
          .send({ capacity: 1 })
          .expect(200);
        await saveSchedule(full, {
          ...baseSchedule(),
          days: [dayIn(10)],
        }).expect(200);
        await candidate(full, 'seat@test.dev', [
          { committeeId: backEndId, startsAt: slot(0) },
        ]).expect(201);
        const res = await candidate(full, 'late@test.dev', [
          { committeeId: backEndId, startsAt: slot(1) },
        ]).expect(201);
        const body = res.body as RegResult;
        lateCode = body.ticketCode;
        expect(body.status).toBe('waitlisted');
        expect(body.interviews).toBeUndefined();
        // The waiting-list email doesn't give the event's start as "the time".
        const mail = mailsTo('late@test.dev').at(-1)!;
        expect(mail.subject).toMatch(/waiting list/);
        expect(mail.html).toContain('once you get a seat');
        expect(mail.html).not.toContain(
          cairoTime(cairoLocalToUtc(dayIn(10), '09:00').toISOString()),
        );
      });

      it('ignores interviews for other events', async () => {
        const ws = (
          await http()
            .post(EV())
            .set(bearer(president))
            .send({
              title: 'Plain workshop',
              category: 'Workshop',
              startsAt: cairoLocalToUtc(dayIn(10), '09:00').toISOString(),
            })
            .expect(201)
        ).body as { id: string };
        await http()
          .patch(EV(`/${ws.id}`))
          .set(bearer(president))
          .send({ published: true, venue: 'Hall B' })
          .expect(200);
        const res = await candidate(ws.id, 'plain@test.dev', [
          { committeeId: backEndId, startsAt: slot(0) },
        ]).expect(201);
        expect((res.body as RegResult).interviews).toBeUndefined();
      });
    });

    type TicketInterviews = {
      open: boolean;
      reason?: string;
      bookings: {
        id: string;
        committeeId: string;
        committee: string;
        startsAt: string;
        locked: boolean;
      }[];
      free: Record<string, string[]>;
    };
    const T = (code: string, rest = '') =>
      `/api/tickets/${code}/interviews${rest}`;
    const mine = async (code: string) =>
      (await http().get(T(code)).expect(200)).body as TicketInterviews;

    describe('booking page', () => {
      it("shows the candidate's interviews", async () => {
        const v = await mine(cand1Code);
        expect(v.open).toBe(true);
        expect(
          v.bookings.map((b) => [b.committeeId, b.startsAt, b.locked]),
        ).toEqual([[backEndId, slot(0), false]]);
        expect(v.free[backEndId].length).toBeGreaterThan(0);
      });

      it('reschedules, keeps one committee, cancels and books again', async () => {
        const before = mailsTo('cand1@test.dev').length;
        const moved = await http()
          .put(T(cand1Code, `/${backEndId}`))
          .send({ startsAt: slot(1, 11) });
        expect(moved.status).toBe(200);
        expect(mailsTo('cand1@test.dev')).toHaveLength(before + 1);
        expect(mailsTo('cand1@test.dev').at(-1)!.subject).toMatch(/moved/i);
        const second = await http()
          .put(T(cand1Code, `/${devOpsId}`))
          .send({ startsAt: slot(2, 11) });
        expect(second.status).toBe(409);
        expect(JSON.stringify(second.body)).toMatch(/one committee/);
        await http()
          .delete(T(cand1Code, `/${backEndId}`))
          .expect(204);
        expect(mailsTo('cand1@test.dev').at(-1)!.subject).toMatch(/cancelled/i);
        await http()
          .put(T(cand1Code, `/${backEndId}`))
          .send({ startsAt: slot(1, 11) })
          .expect(200);
        expect(mailsTo('cand1@test.dev').at(-1)!.subject).toMatch(/booked/i);
        expect(mailsTo('cand1@test.dev')).toHaveLength(before + 3);
        const v = await mine(cand1Code);
        expect(v.bookings.map((b) => [b.committeeId, b.startsAt])).toEqual([
          [backEndId, slot(1, 11)],
        ]);
      });

      it('waits for a seat before booking', async () => {
        const v = await mine(lateCode);
        expect(v.open).toBe(false);
        expect(v.reason).toMatch(/once you have a seat/);
      });

      it('locks interviews less than 24 hours away', async () => {
        const soon = await recruitmentEvent(1, 1);
        await saveSchedule(soon, {
          seasonId,
          days: [dayIn(1)],
          dayStart: '00:00',
          dayEnd: '01:00',
          slotMinutes: 20,
          panels: {},
          open: false,
        }).expect(200);
        const code = (
          (await candidate(soon, 'soon@test.dev').expect(201)).body as RegResult
        ).ticketCode;
        const [reg] = await idb()
          .select()
          .from(eventRegistrations)
          .where(eq(eventRegistrations.ticketCode, code));
        await idb()
          .insert(interviewBookings)
          .values({
            eventId: soon,
            registrationId: reg.id,
            committeeId: backEndId,
            startsAt: cairoLocalToUtc(dayIn(1), '00:00'),
          });
        expect((await mine(code)).bookings[0].locked).toBe(true);
        for (const res of [
          await http().delete(T(code, `/${backEndId}`)),
          await http()
            .put(T(code, `/${backEndId}`))
            .send({
              startsAt: cairoLocalToUtc(dayIn(1), '00:20').toISOString(),
            }),
        ]) {
          expect(res.status).toBe(400);
          expect(JSON.stringify(res.body)).toMatch(/less than 24 hours away/);
        }
      });

      it('offers and books times less than 24 hours away', async () => {
        const near = await recruitmentEvent(1, 1);
        // Tomorrow just after midnight: always ahead, never a full day ahead.
        await saveSchedule(near, {
          seasonId,
          days: [dayIn(1)],
          dayStart: '00:00',
          dayEnd: '01:00',
          slotMinutes: 20,
          panels: {},
          open: true,
        }).expect(200);
        const times = ['00:00', '00:20', '00:40'].map((t) =>
          cairoLocalToUtc(dayIn(1), t).toISOString(),
        );
        expect((await slotsFor(near)).free[backEndId]).toEqual(times);
        const res = await candidate(near, 'near@test.dev', [
          { committeeId: backEndId, startsAt: times[1] },
        ]).expect(201);
        const body = res.body as RegResult;
        expect(body.interviews!.booked).toEqual([
          { committeeId: backEndId, committee: 'Back End', startsAt: times[1] },
        ]);
        expect(body.interviews!.lost).toEqual([]);
        // The booked time is gone for the next person; the others stay.
        expect((await slotsFor(near)).free[backEndId]).toEqual([
          times[0],
          times[2],
        ]);
        // A later booking from the ticket page works this close too.
        const late = (
          (
            await candidate(near, 'near2@test.dev', [
              { committeeId: devOpsId, startsAt: times[0] },
            ]).expect(201)
          ).body as RegResult
        ).ticketCode;
        expect((await mine(late)).free[devOpsId]).toEqual([times[1], times[2]]);
      });

      it("emails the candidate's interview time, never the event's start", async () => {
        const [reg] = await idb()
          .select()
          .from(eventRegistrations)
          .where(eq(eventRegistrations.email, 'near@test.dev'));
        const near = reg.eventId;
        const interview = cairoTime(
          cairoLocalToUtc(dayIn(1), '00:20').toISOString(),
        );
        const eventStart = cairoTime(
          cairoLocalToUtc(dayIn(1), '09:00').toISOString(),
        );
        const lastTo = (to: string) => {
          const m = mailsTo(to).at(-1)!;
          return { subject: m.subject, all: `${m.html}\n${m.text}` };
        };

        // The ticket sent at registration.
        let mail = lastTo('near@test.dev');
        expect(mail.subject).toMatch(/Your ticket/);
        expect(mail.all).toContain(interview);
        expect(mail.all).not.toContain(eventStart);

        // The ticket sent again (registering twice) still shows it.
        const before = mailsTo('near@test.dev').length;
        await candidate(near, 'near@test.dev', [
          { committeeId: backEndId, startsAt: slot(0) },
        ]).expect(409);
        expect(mailsTo('near@test.dev').length).toBe(before + 1);
        mail = lastTo('near@test.dev');
        expect(mail.subject).toMatch(/Your ticket/);
        expect(mail.all).toContain(interview);
        expect(mail.all).not.toMatch(/not booked yet/);
        expect(mail.all).not.toContain(eventStart);

        // "Details changed" (here: a new venue).
        await http()
          .patch(EV(`/${near}`))
          .set(bearer(president))
          .send({ venue: 'Hall B', notifyChanges: true })
          .expect(200);
        mail = lastTo('near@test.dev');
        expect(mail.subject).toMatch(/details changed/);
        expect(mail.all).toContain(`Back End, ${interview}`);
        expect(mail.all).toContain('Hall B');
        expect(mail.all).not.toContain(eventStart);
        expect(mail.all).not.toContain('When:');

        // A custom campaign's test send uses an interview time as its example.
        await http()
          .post('/api/admin/mail/test')
          .set(bearer(president))
          .send({
            subject: 'Interview details',
            heading: 'Hello {{firstName}}',
            body: 'Your interview: {{interviewTime}}',
            eventId: near,
          })
          .expect(200);
        mail = lastTo('boss@test.dev');
        expect(mail.subject).toMatch(/TEST/);
        // The event's earliest booked interview (near2's, at 00:00).
        expect(mail.all).toContain(
          `Your interview: DevOps & Cloud: ${cairoTime(
            cairoLocalToUtc(dayIn(1), '00:00').toISOString(),
          )} (Cairo time)`,
        );
        expect(mail.all).not.toContain(eventStart);
      });
    });

    type BoardView = {
      committees: { id: string; name: string }[];
      bookings: {
        id: string;
        registrationId: string;
        name: string;
        email: string;
        committeeId: string;
        startsAt: string;
        answers: Record<string, unknown>;
        otherInterviews: { committee: string; startsAt: string }[];
      }[];
      needsMoving: string[];
      notBooked?: { registrationId: string; name: string; email: string }[];
    };
    const board = async (id: string, t = president) =>
      (
        await http()
          .get(EV(`/${id}/interviews`))
          .set(bearer(t))
          .expect(200)
      ).body as BoardView;
    const AI = (path: string) => `/api/admin/interviews${path}`;
    let nobookReg = '';

    describe('organiser and leaders', () => {
      it('lets a leader see only their committee', async () => {
        // Someone registered while booking was paused has no interview.
        await saveSchedule(eventId, { ...baseSchedule(), open: false }).expect(
          200,
        );
        await candidate(eventId, 'nobook@test.dev').expect(201);
        await saveSchedule(eventId, baseSchedule()).expect(200);
        const v = await board(eventId, leaderToken);
        expect(v.committees.map((c) => c.id)).toEqual([backEndId]);
        expect(v.bookings.length).toBeGreaterThan(0);
        expect(v.bookings.every((b) => b.committeeId === backEndId)).toBe(true);
        const c1 = v.bookings.find((b) => b.email === 'cand1@test.dev')!;
        expect(c1.answers).toMatchObject({ faculty: 'CS' });
        expect(c1.otherInterviews).toEqual([]);
        expect(v.notBooked).toBeUndefined();
        const mine = (
          await http().get(AI('/mine')).set(bearer(leaderToken)).expect(200)
        ).body as {
          events: { id: string; committees: { id: string }[] }[];
          manage: boolean;
        };
        expect(mine.manage).toBe(false);
        const ev = mine.events.find((e) => e.id === eventId)!;
        expect(ev.committees.map((c) => c.id)).toEqual([backEndId]);
      });

      it('refuses people who lead nothing', async () => {
        const nobody = await inviteAndJoin(president, 'nolead@test.dev', []);
        await http()
          .get(EV(`/${eventId}/interviews`))
          .set(bearer(nobody))
          .expect(403);
        const mine = (
          await http().get(AI('/mine')).set(bearer(nobody)).expect(200)
        ).body as { events: unknown[] };
        expect(mine.events).toEqual([]);
      });

      it('shows organisers everything, including who has not booked', async () => {
        const v = await board(eventId);
        expect(v.committees.map((c) => c.id)).toEqual(
          expect.arrayContaining([backEndId, devOpsId]),
        );
        expect(v.bookings.some((b) => b.committeeId === devOpsId)).toBe(true);
        // Organisers also see Recruitment events that have no schedule yet.
        const fresh = await recruitmentEvent(25, 25);
        const m = (
          await http().get(AI('/mine')).set(bearer(president)).expect(200)
        ).body as { events: { id: string }[]; manage: boolean };
        expect(m.manage).toBe(true);
        expect(m.events.map((e) => e.id)).toEqual(
          expect.arrayContaining([eventId, fresh]),
        );
        const nb = v.notBooked!.find((n) => n.email === 'nobook@test.dev')!;
        expect(nb).toBeDefined();
        nobookReg = nb.registrationId;
      });

      it('lets organisers book, move and cancel', async () => {
        const v = await board(eventId);
        const cand3 = v.bookings.find((b) => b.email === 'cand3@test.dev')!;
        // Into a slot blocked for DevOps: organisers may.
        const moved = await http()
          .put(AI(`/${cand3.id}`))
          .set(bearer(president))
          .send({ startsAt: slot(5) });
        expect(moved.status).toBe(200);
        expect(mailsTo('cand3@test.dev').at(-1)!.subject).toMatch(/moved/i);
        await http()
          .post(EV(`/${eventId}/interviews`))
          .set(bearer(president))
          .send({
            registrationId: nobookReg,
            committeeId: devOpsId,
            startsAt: slot(2, 11),
          })
          .expect(201);
        expect(mailsTo('nobook@test.dev').at(-1)!.subject).toMatch(/booked/i);
        // A second committee for the same candidate is refused.
        await http()
          .post(EV(`/${eventId}/interviews`))
          .set(bearer(president))
          .send({
            registrationId: nobookReg,
            committeeId: backEndId,
            startsAt: slot(4),
          })
          .expect(409);
        // DevOps has one panel and nobook is at slot(2, 11).
        const full = await http()
          .put(AI(`/${cand3.id}`))
          .set(bearer(president))
          .send({ startsAt: slot(2, 11) });
        expect(full.status).toBe(409);
        await http()
          .delete(AI(`/${cand3.id}`))
          .set(bearer(president))
          .expect(204);
        expect(mailsTo('cand3@test.dev').at(-1)!.subject).toMatch(/cancelled/i);
        await http()
          .put(AI(`/${cand3.id}`))
          .set(bearer(leaderToken))
          .send({ startsAt: slot(0) })
          .expect(403);
      });

      it('flags bookings a schedule change no longer fits', async () => {
        await saveSchedule(eventId, {
          ...baseSchedule(),
          dayEnd: '10:40',
        }).expect(200);
        let v = await board(eventId);
        const late = v.bookings.find((b) => b.startsAt === slot(3))!;
        expect(v.needsMoving).toContain(late.id);
        await saveSchedule(eventId, baseSchedule()).expect(200);
        // Two Back End interviews in one slot, then only one panel.
        const cand4 = (await board(eventId)).bookings.find(
          (b) => b.email === 'cand4@test.dev' && b.committeeId === backEndId,
        )!;
        await http()
          .put(AI(`/${cand4.id}`))
          .set(bearer(president))
          .send({ startsAt: slot(3) })
          .expect(200);
        await saveSchedule(eventId, { ...baseSchedule(), panels: {} }).expect(
          200,
        );
        v = await board(eventId);
        expect(v.needsMoving).toEqual([cand4.id]);
        await saveSchedule(eventId, baseSchedule()).expect(200);
        expect((await board(eventId)).needsMoving).toEqual([]);
      });
    });

    describe('cancelling, check-in and reminders', () => {
      const regOf = async (email: string, ev = eventId) =>
        (
          await idb()
            .select()
            .from(eventRegistrations)
            .where(eq(eventRegistrations.email, email))
        ).find((r) => r.eventId === ev)!;
      const bookingsOfReg = async (id: string) =>
        idb()
          .select()
          .from(interviewBookings)
          .where(eq(interviewBookings.registrationId, id));
      type Scan = {
        result: string;
        interviews?: { committee: string; startsAt: string }[];
      };

      it('cancels the interviews of a self-cancelled registration', async () => {
        const r = await regOf('cand4@test.dev');
        expect((await bookingsOfReg(r.id)).length).toBeGreaterThan(0);
        await http().post(`/api/tickets/${r.ticketCode}/cancel`).expect(200);
        expect(await bookingsOfReg(r.id)).toEqual([]);
        const mail = mailsTo('cand4@test.dev').at(-1)!;
        expect(mail.subject).toMatch(/cancelled/i);
        expect(mail.html).toContain('Back End');
      });

      it('lists cancelled interviews when the board cancels someone', async () => {
        const r = await regOf('nobook@test.dev');
        await http()
          .post(`/api/admin/registrations/${r.id}/cancel`)
          .set(bearer(president))
          .expect(204);
        expect(await bookingsOfReg(r.id)).toEqual([]);
        expect(mailsTo('nobook@test.dev').at(-1)!.html).toMatch(/DevOps/);
      });

      it('deletes interviews when the event is cancelled', async () => {
        const [full] = await idb()
          .select()
          .from(eventRegistrations)
          .where(eq(eventRegistrations.email, 'seat@test.dev'));
        expect((await bookingsOfReg(full.id)).length).toBe(1);
        await http()
          .post(EV(`/${full.eventId}/cancel`))
          .set(bearer(president))
          .expect(200);
        expect(await bookingsOfReg(full.id)).toEqual([]);
        const mail = mailsTo('seat@test.dev').at(-1)!;
        expect(mail.subject).toMatch(/Event cancelled/);
        expect(mail.html).toContain('Back End');
        // Their interview time, not the event's start (9:00 that day).
        expect(mail.html).toContain(cairoTime(slot(0)));
        expect(mail.html).not.toContain(
          cairoTime(cairoLocalToUtc(dayIn(10), '09:00').toISOString()),
        );
      });

      it('shows interviews when scanning, even the second time', async () => {
        const r = await regOf('cand1@test.dev');
        const scan = async () =>
          (
            await http()
              .post(`/api/admin/events/${eventId}/checkin`)
              .set(bearer(president))
              .send({ code: r.ticketCode })
              .expect(200)
          ).body as Scan;
        const first = await scan();
        expect(first.result).toBe('checked_in');
        expect(first.interviews!.map((i) => i.committee)).toEqual(['Back End']);
        const again = await scan();
        expect(again.result).toBe('already');
        expect(again.interviews).toHaveLength(1);
        const list = (
          await http()
            .get(`/api/admin/events/${eventId}/registrations`)
            .set(bearer(president))
            .expect(200)
        ).body as {
          registrations: { email: string; interviews: unknown[] }[];
        };
        expect(
          list.registrations.find((x) => x.email === 'cand1@test.dev')!
            .interviews,
        ).toHaveLength(1);
      });

      it('nudges candidates who have not booked, once', async () => {
        const service = app.get(RegistrationsService);
        const now = cairoLocalToUtc(dayIn(8), '09:00');
        await service.sendReminders(now);
        const nudges = (to: string) =>
          mailsTo(to).filter((m) => /book your interview/i.test(m.subject));
        expect(nudges('cand3@test.dev')).toHaveLength(1);
        expect(nudges('cand2@test.dev')).toHaveLength(0);
        await service.sendReminders(now);
        expect(nudges('cand3@test.dev')).toHaveLength(1);
      });

      it('reminds candidates the day before their interviews', async () => {
        const service = app.get(RegistrationsService);
        const now = cairoLocalToUtc(dayIn(9), '09:00');
        const tomorrowSubject = /^Tomorrow:/;
        await service.sendReminders(now);
        const reminders = (to: string) =>
          mailsTo(to).filter((m) => /interview tomorrow/i.test(m.subject));
        expect(reminders('cand2@test.dev')).toHaveLength(1);
        expect(reminders('cand2@test.dev')[0].html).toContain('Back End');
        // cand1's interviews are the day after.
        expect(reminders('cand1@test.dev')).toHaveLength(0);
        // No generic "Tomorrow:" email for a Recruitment event with a schedule.
        expect(
          mailsTo('cand2@test.dev').some((m) =>
            tomorrowSubject.test(m.subject),
          ),
        ).toBe(false);
        await service.sendReminders(now);
        expect(reminders('cand2@test.dev')).toHaveLength(1);
      });
    });

    describe('review fixes', () => {
      it('keeps a schedule whose season has no committees in the organiser list', async () => {
        const empty = (
          await http()
            .post('/api/admin/seasons')
            .set(bearer(president))
            .send({ number: 40 })
            .expect(201)
        ).body as { id: string };
        const ev = await recruitmentEvent(30, 30);
        await saveSchedule(ev, {
          seasonId: empty.id,
          days: [dayIn(30)],
          dayStart: '10:00',
          dayEnd: '12:00',
          slotMinutes: 20,
          panels: {},
          open: true,
        }).expect(200);
        const m = (
          await http().get(AI('/mine')).set(bearer(president)).expect(200)
        ).body as { events: { id: string }[] };
        expect(m.events.map((e) => e.id)).toContain(ev);
      });

      it("ignores a default panel count for another season's committee", async () => {
        const ev = await recruitmentEvent(31, 31);
        await saveSchedule(ev, {
          seasonId,
          days: [dayIn(31)],
          dayStart: '10:00',
          dayEnd: '12:00',
          slotMinutes: 20,
          panels: { [backEndId]: 2 },
          open: true,
        }).expect(200);
        const s26 = await iseason(26);
        const res = await saveSchedule(ev, {
          seasonId: s26.id,
          days: [dayIn(31)],
          dayStart: '10:00',
          dayEnd: '12:00',
          slotMinutes: 20,
          panels: { [backEndId]: 1 },
          open: true,
        });
        expect(res.status).toBe(200);
        // The schedule page lists the committees of a season being picked.
        const v = (
          await http()
            .get(EV(`/${ev}/interview-schedule?seasonId=${seasonId}`))
            .set(bearer(president))
            .expect(200)
        ).body as ScheduleView;
        expect(v.committees.map((c) => c.id)).toContain(backEndId);
      });

      it('saves a schedule that still lists a committee removed since', async () => {
        const addCommittee = async (name: string) =>
          (
            await http()
              .post(A(`/seasons/${seasonId}/committees`))
              .set(bearer(president))
              .send({
                name,
                track: 'technical',
                icon: 'cpu',
                description: '',
                tasks: [],
              })
              .expect(201)
          ).body as { id: string };
        const ev = await recruitmentEvent(32, 32);
        const body = {
          seasonId,
          days: [dayIn(32)],
          dayStart: '10:00',
          dayEnd: '12:00',
          slotMinutes: 20,
          open: true,
        };
        const gone = await addCommittee('Short Lived');
        await saveSchedule(ev, {
          ...body,
          panels: { [backEndId]: 2, [gone.id]: 3 },
        }).expect(200);
        await http()
          .delete(A(`/committees/${gone.id}`))
          .set(bearer(president))
          .expect(204);
        // The form sends back the saved counts plus the organiser's change.
        const added = await addCommittee('Newcomer');
        const saved = (await scheduleOf(ev)).schedule!.panels;
        const res = await saveSchedule(ev, {
          ...body,
          panels: { ...saved, [added.id]: 2 },
        });
        expect(res.status).toBe(200);
        expect((await scheduleOf(ev)).schedule!.panels).toEqual({
          [backEndId]: 2,
          [added.id]: 2,
        });
        await http()
          .delete(A(`/committees/${added.id}`))
          .set(bearer(president))
          .expect(204);
      });

      it('tells a cancelled registration it is cancelled', async () => {
        const r = (
          await idb()
            .select()
            .from(eventRegistrations)
            .where(eq(eventRegistrations.email, 'cand4@test.dev'))
        )[0];
        const v = await mine(r.ticketCode);
        expect(v.open).toBe(false);
        expect(v.reason).toMatch(/registration is cancelled/);
      });
    });

    describe('resending interview details', () => {
      const resend = (body: object = {}, t = president) =>
        http()
          .post(EV(`/${eventId}/interviews/resend`))
          .set(bearer(t))
          .send(body);

      it('emails every confirmed candidate their real interview time', async () => {
        const confirmed = (
          await idb()
            .select()
            .from(eventRegistrations)
            .where(eq(eventRegistrations.eventId, eventId))
        ).filter((r) => r.status === 'confirmed');
        const before = outbox.length;
        const res = await resend().expect(200);
        expect(res.body).toEqual({
          sent: confirmed.length,
          failed: 0,
          unsent: [],
        });
        expect(outbox.length - before).toBe(confirmed.length);
        const c1 = mailsTo('cand1@test.dev').at(-1)!;
        expect(c1.subject).toMatch(/^Your interview details:/);
        expect(c1.text).toContain('Back End');
        expect(c1.text).toContain(cairoTime(slot(1, 11)));
        expect(c1.attachments?.length).toBe(1);
        const c3 = mailsTo('cand3@test.dev').at(-1)!;
        expect(c3.text).toMatch(/haven't booked/);
        // Cancelled registrations get nothing.
        expect(mailsTo('cand4@test.dev').at(-1)!.subject).not.toMatch(
          /Your interview details:/,
        );
      });

      it('can resend to some candidates only', async () => {
        const [r] = await idb()
          .select()
          .from(eventRegistrations)
          .where(eq(eventRegistrations.email, 'cand2@test.dev'));
        const before = outbox.length;
        const res = await resend({ registrationIds: [r.id] }).expect(200);
        expect((res.body as { sent: number }).sent).toBe(1);
        expect(outbox.length - before).toBe(1);
      });

      it('requires interviews.manage', async () => {
        await resend({}, leaderToken).expect(403);
      });
    });
  });

  describe('board calendar', () => {
    type Cal = {
      canManage: boolean;
      audiences: string[];
      events: { title: string; audience: string }[];
    };
    const calendar = (t: string) =>
      http().get('/api/admin/calendar').set(bearer(t));
    const addEvent = (title: string, audience: string) =>
      http()
        .post('/api/admin/calendar')
        .set(bearer(president))
        .send({
          title,
          audience,
          startsAt: '2030-01-10T10:00:00.000Z',
          endsAt: '2030-01-10T11:00:00.000Z',
        })
        .expect(201);
    let boardMember: string;
    let roleAdmin: string;
    let boardRoleId: string;

    it('shows each role the events meant for it, and emails them', async () => {
      boardRoleId = await roleId(president, 'Board');
      boardMember = await inviteAndJoin(president, 'cal-board@test.dev', [
        boardRoleId,
      ]);
      await addEvent('Board sync', 'board');
      await addEvent('High Board retreat', 'high_board');
      const v = (await calendar(boardMember).expect(200)).body as Cal;
      expect(v.canManage).toBe(false);
      expect(v.audiences.sort()).toEqual(['board', 'both']);
      expect(v.events.map((e) => e.title)).toEqual(['Board sync']);
      // The notification is sent in the background.
      for (let i = 0; i < 50 && !lastMailTo('cal-board@test.dev'); i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const mails = outbox.filter((m) => m.to === 'cal-board@test.dev');
      expect(mails.some((m) => /Board sync/.test(m.subject))).toBe(true);
      expect(mails.some((m) => /retreat/.test(m.subject))).toBe(false);
    });

    it('goes by the role itself, so a look-alike role gets nothing', async () => {
      const made = await http()
        .post('/api/roles')
        .set(bearer(president))
        .send({ name: 'Role Admins', permissions: ['roles.manage'] })
        .expect(201);
      roleAdmin = await inviteAndJoin(president, 'cal-roles@test.dev', [
        (made.body as Role).id,
      ]);
      await calendar(roleAdmin).expect(403);

      // The real role is renamed: its members keep their calendar...
      await http()
        .patch(`/api/roles/${boardRoleId}`)
        .set(bearer(president))
        .send({ name: 'Committee Leads' })
        .expect(200);
      await calendar(boardMember).expect(200);

      // ...and someone who manages roles can't get in by creating a new
      // role with the old name and joining it.
      const fake = await http()
        .post('/api/roles')
        .set(bearer(roleAdmin))
        .send({ name: 'Board', permissions: [] })
        .expect(201);
      await http()
        .put(`/api/roles/${(fake.body as Role).id}/members`)
        .set(bearer(roleAdmin))
        .send({ userIds: [(await me(roleAdmin)).id] })
        .expect(204);
      expect((await me(roleAdmin)).roles.map((r) => r.name)).toContain('Board');
      await calendar(roleAdmin).expect(403);
    });

    it("doesn't let the calendar's roles be deleted", async () => {
      const res = await http()
        .delete(`/api/roles/${boardRoleId}`)
        .set(bearer(president))
        .expect(400);
      expect((res.body as { message: string }).message).toMatch(
        /Board calendar is shared with this role/,
      );
    });
  });
});
