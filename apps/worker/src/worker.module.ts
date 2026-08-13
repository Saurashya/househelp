import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@househelp/db';
import { QueueModule } from './queue/queue.module';

/**
 * The worker reuses the API's providers rather than duplicating them — same
 * PrismaService, same TransactionHost, no HTTP listener (§2, §3).
 *
 * Handlers land with their sprints: the assignment cascade in Sprint 5, the
 * quality and reconciliation crons in Sprints 3 and 8.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, cache: true }), PrismaModule, QueueModule],
})
export class WorkerModule {}
