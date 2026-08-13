import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import PgBoss from 'pg-boss';
import { ALL_QUEUES, type QueueName } from './jobs';

/**
 * pg-boss keeps the queue in Postgres: no Redis, transactionally consistent with
 * business data, and it survives a restart (§3).
 *
 * Retries are configured here and nowhere else. A handler killed mid-transaction
 * is recoverable thanks to idempotency keys — but only if retries actually happen
 * (§22).
 */
const RETRY = {
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: 120,
} as const;

@Injectable()
export class QueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(QueueService.name);
  private readonly boss: PgBoss;

  constructor(connectionString: string) {
    this.boss = new PgBoss({ connectionString, schema: 'pgboss' });
    this.boss.on('error', (e) => this.log.error(e));
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
    for (const q of ALL_QUEUES) {
      await this.boss.createQueue(q);
    }
    this.log.log(`pg-boss started, ${ALL_QUEUES.length} queues ready`);
  }

  /**
   * SIGTERM: stop taking new jobs, let in-flight handlers finish (30s grace),
   * close the pool (§22).
   */
  async onApplicationShutdown(signal?: string): Promise<void> {
    this.log.log(`shutting down (${signal ?? 'no signal'}) — draining pg-boss`);
    await this.boss.stop({ graceful: true, close: true, timeout: 30_000 });
  }

  send<T extends object>(name: QueueName, data: T): Promise<string | null> {
    return this.boss.send(name, data, RETRY);
  }

  sendAt<T extends object>(name: QueueName, data: T, at: Date): Promise<string | null> {
    return this.boss.sendAfter(name, data, RETRY, at);
  }

  /** Cron-style. `schedule` is idempotent — re-registering replaces the entry. */
  schedule<T extends object>(name: QueueName, cron: string, data: T): Promise<void> {
    return this.boss.schedule(name, cron, data, RETRY);
  }

  work<T extends object>(name: QueueName, handler: (data: T) => Promise<void>): Promise<string> {
    return this.boss.work<T>(name, async ([job]) => {
      if (job) await handler(job.data);
    });
  }
}
