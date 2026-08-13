import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  // Standalone application context — same DI container as the API, no HTTP server.
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: false,
  });

  // Lets QueueService.onApplicationShutdown drain in-flight handlers on SIGTERM.
  app.enableShutdownHooks();

  new Logger('worker').log('worker up — waiting for jobs');
}

void bootstrap();
