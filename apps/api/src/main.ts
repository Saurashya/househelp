import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import type { Env } from './config/env';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService<Env, true>);

  app.use(cookieParser());

  // Never `origin: '*'` with credentials — it silently fails and costs an
  // afternoon (§15).
  app.enableCors({
    origin: [config.get('WEB_ORIGIN', { infer: true })],
    credentials: true,
  });

  // The generated typed client is the main payoff of the API/web split (§21).
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('househelp API')
      .setDescription('Phase 1 — Kathmandu + Lalitpur, cleaning, Express lane')
      .setVersion('1.0')
      .addCookieAuth('access_token')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('docs', app, doc);

  app.enableShutdownHooks();

  const port = config.get('API_PORT', { infer: true });
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
