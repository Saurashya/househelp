import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

/** PrismaClient minus $transaction/$connect — what a callback gets inside a tx. */
export type Tx = Prisma.TransactionClient;

/**
 * Threading a `tx` handle through every call is unbearable in Nest, so the active
 * transaction lives in AsyncLocalStorage and a service method transparently joins
 * whatever transaction is already in flight (TRD §7).
 */
@Injectable()
export class TransactionHost {
  private readonly als = new AsyncLocalStorage<Tx>();

  constructor(private readonly root: PrismaService) {}

  /** The active transaction, or the root client if none. */
  get db(): PrismaService | Tx {
    return this.als.getStore() ?? this.root;
  }

  /** True while a transaction is in flight on this async context. */
  get inTransaction(): boolean {
    return this.als.getStore() !== undefined;
  }

  /** Joins an existing transaction if one is active; otherwise opens one. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const existing = this.als.getStore();
    if (existing) return fn();

    return this.root.$transaction((tx) => this.als.run(tx, fn), {
      // Defaults are 5s timeout / 2s maxWait. The accept path (§9.3) takes a
      // FOR UPDATE lock, runs the ranking query, mutates credits and writes two
      // updates — under a 20-way concurrent accept, 5s is not enough. Set once
      // here rather than at every call site.
      maxWait: 5_000,
      timeout: 30_000,
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }
}
