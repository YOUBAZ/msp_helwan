import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { securityHeaders } from './common/security-headers';

/** Everything every instance of the API needs (shared by main.ts and tests). */
export function configureApp(app: NestExpressApplication) {
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
