import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { QueueService, QUEUE } from '@househelp/adapters';
import { TransactionHost } from '@househelp/db';
import { JobStateService, NotificationsService, RankingService } from '@househelp/api';

/** §9.2. Ten minutes is long enough to answer, short enough that the customer waits once. */
const OFFER_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;

export interface OfferMessage {
  jobId: string;
  position: number;
}

@Injectable()
export class AssignmentHandlers implements OnApplicationBootstrap {
  private readonly log = new Logger(AssignmentHandlers.name);

  constructor(
    private readonly txHost: TransactionHost,
    private readonly ranking: RankingService,
    private readonly jobs: JobStateService,
    private readonly queue: QueueService,
    private readonly notify: NotificationsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.work<{ jobId: string }>(QUEUE.assignmentStart, (d) => this.start(d));
    await this.queue.work<OfferMessage>(QUEUE.assignmentOffer, (d) => this.offer(d));
    await this.queue.work<OfferMessage>(QUEUE.assignmentExpire, (d) => this.expire(d));
  }

  async start({ jobId }: { jobId: string }): Promise<void> {
    const firstOffer = await this.txHost.run(async () => {
      const job = await this.jobs.lock(jobId);
      // Cancelled, or a retry of a cascade that already ran — either way, drop it.
      if (job.status !== 'REQUESTED') return false;

      const candidates = await this.ranking.rank(job);

      // ASSIGNING first: ASSIGNMENT_FAILED is only reachable from it (§5), so a job
      // with no candidates still has to pass through the state the machine expects.
      await this.jobs.transition(jobId, 'ASSIGNING', {
        actorType: 'SYSTEM',
        // The whole scored list, not just the winners — a provider asking "why didn't
        // I get that job" needs an answer (§9.1).
        meta: { candidates },
      });

      if (!candidates.length) {
        await this.jobs.failAssignment(jobId, 'NO_CANDIDATES');
        return false;
      }

      await this.txHost.db.assignmentAttempt.createMany({
        data: candidates.slice(0, MAX_ATTEMPTS).map((c, i) => ({
          jobId,
          businessId: c.id,
          position: i,
          score: c.score.toFixed(4),
        })),
      });
      return true;
    });

    if (firstOffer) await this.queue.send(QUEUE.assignmentOffer, { jobId, position: 0 });
  }

  async offer({ jobId, position }: OfferMessage): Promise<void> {
    const expiresAt = new Date(Date.now() + OFFER_TTL_MS);

    const offered = await this.txHost.run(async () => {
      const job = await this.jobs.lock(jobId);
      if (job.status !== 'ASSIGNING') return null;

      // updateMany returns { count } — that count IS the compare-and-swap result.
      const { count } = await this.txHost.db.assignmentAttempt.updateMany({
        where: { jobId, position, status: 'QUEUED' },
        data: { status: 'OFFERED', offeredAt: new Date(), expiresAt },
      });
      if (count === 0) return null;

      const [row] = await this.txHost.db.$queryRaw<{ phone_e164: string }[]>`
        select u.phone_e164
          from assignment_attempts aa
          join provider_businesses pb on pb.id = aa.business_id
          join users u on u.id = pb.owner_user_id
         where aa.job_id = ${jobId}::uuid and aa.position = ${position}`;
      return row?.phone_e164 ?? null;
    });

    if (!offered) return;

    await this.notify.enqueue(offered, 'OFFER_RECEIVED', { jobId });
    await this.queue.sendAt(QUEUE.assignmentExpire, { jobId, position }, expiresAt);
  }

  async expire({ jobId, position }: OfferMessage): Promise<void> {
    const moved = await this.txHost.run(async () => {
      const { count } = await this.txHost.db.assignmentAttempt.updateMany({
        // count is 0 if the provider already accepted — the CAS is the whole check.
        where: { jobId, position, status: 'OFFERED' },
        data: { status: 'EXPIRED', respondedAt: new Date() },
      });
      return count > 0;
    });
    if (!moved) return;

    if (position + 1 < MAX_ATTEMPTS) {
      await this.queue.send(QUEUE.assignmentOffer, { jobId, position: position + 1 });
      return;
    }

    const customerPhone = await this.txHost.run(async () => {
      await this.jobs.failAssignment(jobId, 'CASCADE_EXHAUSTED');
      const [row] = await this.txHost.db.$queryRaw<{ phone_e164: string }[]>`
        select u.phone_e164 from jobs j join users u on u.id = j.customer_id
         where j.id = ${jobId}::uuid`;
      return row?.phone_e164 ?? null;
    });

    // Ops needs to know before the customer complains.
    this.log.error(`ASSIGNMENT_FAILED job=${jobId} reason=CASCADE_EXHAUSTED`);
    if (customerPhone) await this.notify.enqueue(customerPhone, 'SLOT_UNAVAILABLE', { jobId });
  }
}
