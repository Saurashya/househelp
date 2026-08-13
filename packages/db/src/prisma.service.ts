import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * The root client. Inject this ONLY inside TransactionHost — everything else
 * goes through `TransactionHost.db`, or a raw query issued on the root client
 * inside a transaction silently runs on a different pooled connection and your
 * `FOR UPDATE` locks nothing (TRD §7, trap 2).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
