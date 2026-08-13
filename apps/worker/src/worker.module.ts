import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@househelp/db';
import { QueueModule } from '@househelp/adapters';
import { validateEnv } from '@househelp/api';
import { HandlersModule } from './handlers/handlers.module';

/**
 * The worker reuses the API's providers rather than duplicating them — same
 * PrismaService, same TransactionHost, no HTTP listener (§2, §3).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
      cache: true,
    }),
    PrismaModule,
    QueueModule,
    HandlersModule,
  ],
})
export class WorkerModule {}
