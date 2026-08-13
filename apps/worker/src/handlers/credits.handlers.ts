import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { QueueService, QUEUE } from '@househelp/adapters';
import { CreditsService } from '@househelp/api';

/**
 * §8 invariant 4: the balance column is a cache, the ledger is truth. Nightly this
 * asserts they still agree and shouts if they do not — a silent drift here is money
 * that either never existed or quietly vanished from a provider's account.
 */
@Injectable()
export class CreditsHandlers implements OnApplicationBootstrap {
  private readonly log = new Logger(CreditsHandlers.name);

  constructor(
    private readonly queue: QueueService,
    private readonly credits: CreditsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.work(QUEUE.creditReconcile, () => this.reconcile());
    // 02:15 Asia/Kathmandu, off the hour so it does not collide with everything
    // else cron-scheduled on the hour.
    await this.queue.schedule(QUEUE.creditReconcile, '30 20 * * *', {});
  }

  async reconcile(): Promise<void> {
    const drift = await this.credits.reconcile();
    if (!drift.length) {
      this.log.log('credit reconciliation clean');
      return;
    }
    // Loud, and it stays loud: this never self-heals by rewriting the balance.
    // A human decides which side is wrong, because one of them is a real mistake.
    for (const d of drift) {
      this.log.error(
        `CREDIT DRIFT business=${d.businessId} balance=${d.balance} ledger=${d.ledgerBalance}`,
      );
    }
  }
}
