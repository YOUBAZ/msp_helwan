import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const FAILED = 'We couldn’t confirm you’re human. Please try again.';

/**
 * "Are you human?" check for the public forms (Cloudflare Turnstile). Those
 * forms send email, so without it a script could use them to flood inboxes
 * and exhaust the club's daily sending quota.
 *
 * On only when TURNSTILE_SECRET_KEY is set (with the matching site key on the
 * website); otherwise every request passes.
 */
@Injectable()
export class CaptchaService {
  private readonly log = new Logger('Captcha');
  private readonly secret?: string;

  constructor(config: ConfigService) {
    this.secret = config.get<string>('TURNSTILE_SECRET_KEY') || undefined;
    if (!this.secret && config.get('NODE_ENV') === 'production') {
      this.log.warn(
        'TURNSTILE_SECRET_KEY not set: public forms are not protected by a human check.',
      );
    }
  }

  get enabled() {
    return !!this.secret;
  }

  /** Throws unless `token` is a fresh, valid answer from the website's widget. */
  async assert(token?: string): Promise<void> {
    if (!this.secret) return;
    if (!token) throw new BadRequestException(FAILED);
    let result: { success?: boolean };
    try {
      const res = await fetch(VERIFY_URL, {
        method: 'POST',
        body: new URLSearchParams({ secret: this.secret, response: token }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      result = (await res.json()) as { success?: boolean };
    } catch (err) {
      // The checking service is unreachable: don't lock everyone out of
      // registering. The request limits still apply.
      this.log.error(`Could not verify: ${(err as Error).message}`);
      return;
    }
    if (!result.success) throw new BadRequestException(FAILED);
  }
}
