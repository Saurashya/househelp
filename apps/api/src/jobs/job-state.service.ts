import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { assertTransition, DomainError } from '@househelp/core';
import type { JobLane, JobStatus, PriceSnapshot } from '@househelp/contracts';
import { JobEventsService } from './job-events.service';

export interface LockedJob {
  id: string;
  lane: JobLane;
  status: JobStatus;
  customerId: string;
  serviceId: string | null;
  category: string;
  requiresFemaleWorker: boolean;
  scheduledStart: Date;
  scheduledEnd: Date;
  priceSnapshot: PriceSnapshot;
  assignedBusinessId: string | null;
  assignedWorkerId: string | null;
  biddingClosesAt: Date | null;
}

export type ActorType = 'CUSTOMER' | 'PROVIDER' | 'OPS' | 'SYSTEM';

export interface TransitionContext {
  actorType: ActorType;
  actorId?: string;
  reasonCode?: string;
  meta?: Record<string, unknown>;
}

interface JobRow {
  id: string;
  lane: JobLane;
  status: JobStatus;
  customer_id: string;
  service_id: string | null;
  category: string;
  requires_female_worker: boolean;
  scheduled_start: Date;
  scheduled_end: Date;
  price_snapshot: PriceSnapshot;
  assigned_business_id: string | null;
  assigned_worker_id: string | null;
  bidding_closes_at: Date | null;
}

const toLockedJob = (r: JobRow): LockedJob => ({
  id: r.id,
  lane: r.lane,
  status: r.status,
  customerId: r.customer_id,
  serviceId: r.service_id,
  category: r.category,
  requiresFemaleWorker: r.requires_female_worker,
  scheduledStart: r.scheduled_start,
  scheduledEnd: r.scheduled_end,
  priceSnapshot: r.price_snapshot,
  assignedBusinessId: r.assigned_business_id,
  assignedWorkerId: r.assigned_worker_id,
  biddingClosesAt: r.bidding_closes_at,
});

/**
 * The only code permitted to write `jobs.status` (§5). Every transition writes a
 * `job_events` row in the same transaction — that table is the audit log, the
 * dispute evidence and the analytics source at once, so a status change without
 * an event is a bug, not an optimisation.
 */
@Injectable()
export class JobStateService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly events: JobEventsService,
  ) {}

  /**
   * SELECT ... FOR UPDATE. Every writer of a job — accept, cancel, cascade — takes
   * this lock first, so the status they read is the status they act on.
   */
  async lock(jobId: string): Promise<LockedJob> {
    const [row] = await this.txHost.db.$queryRaw<JobRow[]>`
      select id, lane, status, customer_id, service_id, category, requires_female_worker,
             scheduled_start, scheduled_end, price_snapshot,
             assigned_business_id, assigned_worker_id, bidding_closes_at
        from jobs where id = ${jobId}::uuid
       for update`;
    if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });
    return toLockedJob(row);
  }

  /** Non-locking read, for GETs that are not about to write. */
  async find(jobId: string): Promise<LockedJob> {
    const [row] = await this.txHost.db.$queryRaw<JobRow[]>`
      select id, lane, status, customer_id, service_id, category, requires_female_worker,
             scheduled_start, scheduled_end, price_snapshot,
             assigned_business_id, assigned_worker_id, bidding_closes_at
        from jobs where id = ${jobId}::uuid`;
    if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });
    return toLockedJob(row);
  }

  /**
   * Caller must already hold the row lock — this re-reads the status inside the
   * same transaction so a stale `from` can never slip past the state machine.
   */
  async transition(jobId: string, to: JobStatus, ctx: TransitionContext): Promise<void> {
    const db = this.txHost.db;

    const [current] = await db.$queryRaw<{ status: JobStatus }[]>`
      select status from jobs where id = ${jobId}::uuid for update`;
    if (!current) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });

    try {
      assertTransition(current.status, to);
    } catch (e) {
      if (e instanceof DomainError) {
        throw new ConflictException({ code: e.code, message: e.message });
      }
      throw e;
    }

    await db.$executeRaw`update jobs set status = ${to} where id = ${jobId}::uuid`;
    await db.jobEvent.create({
      data: {
        jobId,
        fromStatus: current.status,
        toStatus: to,
        actorType: ctx.actorType,
        actorId: ctx.actorId ?? null,
        reasonCode: ctx.reasonCode ?? null,
        meta: (ctx.meta ?? {}) as object,
      },
    });

    // Fan out to any open SSE stream. Deliberately after the writes and never
    // awaited into the transaction: a subscriber must not be able to hold a job
    // row lock open, and a dropped frame is a refresh, not a lost transition.
    this.events.publish({ jobId, status: to, at: new Date() });
  }

  /** ASSIGNING → ASSIGNMENT_FAILED, terminal. Reached from the cascade only (§9.2). */
  async failAssignment(jobId: string, reasonCode: string): Promise<void> {
    await this.transition(jobId, 'ASSIGNMENT_FAILED', { actorType: 'SYSTEM', reasonCode });
  }
}
