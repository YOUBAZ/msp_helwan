import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './setup';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Behind a hosting proxy (Vercel, Render...), use the visitor's real IP for
  // rate limiting instead of the proxy's.
  if (process.env.VERCEL || process.env.TRUST_PROXY) app.set('trust proxy', 1);
  configureApp(app);
  app.enableCors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:3001')
      .split(',')
      .map((o) => o.trim()),
  });
  const port = Number(process.env.PORT ?? 4001);
  await app.listen(port);
  Logger.log(`API ready on http://localhost:${port}/api`, 'Bootstrap');
}
void bootstrap();
