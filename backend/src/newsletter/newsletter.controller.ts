import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CaptchaService } from '../captcha/captcha.service';
import { SubscribeDto } from './newsletter.dto';
import { NewsletterService } from './newsletter.service';

@Controller('newsletter')
export class NewsletterController {
  constructor(
    private readonly newsletter: NewsletterService,
    private readonly captcha: CaptchaService,
  ) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async subscribe(@Body() dto: SubscribeDto) {
    await this.captcha.assert(dto.captchaToken);
    // The same reply whether or not the email was already on the list, so
    // the form can't be used to check who is subscribed.
    await this.newsletter.subscribe(dto.email);
    return {
      message: 'Thanks for subscribing! We will share club news with you.',
    };
  }
}
