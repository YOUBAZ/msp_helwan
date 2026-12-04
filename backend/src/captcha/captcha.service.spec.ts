import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CaptchaService } from './captcha.service';

const config = (env: Record<string, string>) =>
  ({ get: (k: string) => env[k] }) as unknown as ConfigService;

describe('CaptchaService', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const reply = (body: unknown, ok = true) =>
    jest
      .fn()
      .mockResolvedValue({ ok, status: ok ? 200 : 500, json: () => body });

  it('lets everything through when no secret is configured', async () => {
    global.fetch = jest.fn();
    const c = new CaptchaService(config({}));
    expect(c.enabled).toBe(false);
    await expect(c.assert(undefined)).resolves.toBeUndefined();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refuses a missing token without asking the service', async () => {
    global.fetch = jest.fn();
    const c = new CaptchaService(config({ TURNSTILE_SECRET_KEY: 's' }));
    await expect(c.assert(undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('accepts a token the service confirms, sending the secret and token', async () => {
    const f = reply({ success: true });
    global.fetch = f;
    const c = new CaptchaService(config({ TURNSTILE_SECRET_KEY: 's3' }));
    await expect(c.assert('tok')).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0] as [string, { body: URLSearchParams }];
    expect(url).toContain('challenges.cloudflare.com');
    expect(init.body.get('secret')).toBe('s3');
    expect(init.body.get('response')).toBe('tok');
  });

  it('refuses a token the service rejects', async () => {
    global.fetch = reply({ success: false, 'error-codes': ['invalid'] });
    const c = new CaptchaService(config({ TURNSTILE_SECRET_KEY: 's' }));
    await expect(c.assert('bad')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets people through when the service is unreachable', async () => {
    const c = new CaptchaService(config({ TURNSTILE_SECRET_KEY: 's' }));
    global.fetch = jest.fn().mockRejectedValue(new Error('network down'));
    await expect(c.assert('tok')).resolves.toBeUndefined();
    global.fetch = reply({}, false);
    await expect(c.assert('tok')).resolves.toBeUndefined();
  });
});
