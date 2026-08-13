import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { idempotency } from '@househelp/core';
import { DisputeView, type RaiseDispute, type ResolveDispute } from '@househelp/contracts';
import type { AuthUser } from '../auth/jwt.strategy';
import { JobStateService } from '../jobs/job-state.service';
import { CreditsService } from '../credits/credits.service';
import { assertPolicy, directionFor } from './job-party';

/** PRD §12: raised within 48h of completion, by either side. */
const DISPUTE_WINDOW_HOURS = 48;

interface DisputeRow {
  id: string;
  job_id: string;
  raised_by: string;
  reason_code: string;
  description: string;
  status: DisputeView['status'];
  outcome: string | null;
  created_at: Date;
  resolved_at: Date | null;
}

const toView = (r: DisputeRow): DisputeView =>
  DisputeView.parse({
    id: r.id,
    jobId: r.job_id,
    raisedBy: r.raised_by,
    reasonCode: r.reason_code,
    description: r.description,
    status: r.status,
    outcome: r.outcome,
    createdAt: r.created_at.toISOString(),
    resolvedAt: r.resolved_at?.toISOString() ?? null,
  });

@Injectable()
export class DisputesService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly jobState: JobStateService,
    private readonly credits: CreditsService,
  ) {}

  async raise(jobId: string, user: AuthUser, dto: RaiseDispute): Promise<DisputeView> {
    return this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      assertPolicy(job, user, 'job:dispute');
      directionFor(job, user); // either party may raise; ops may not

      const completedAt = await this.completedAt(jobId);
      if (!completedAt) throw new ConflictException({ code: 'JOB_NOT_COMPLETED' });
      const hoursSince = (Date.now() - completedAt.getTime()) / 3_600_000;
      if (hoursSince > DISPUTE_WINDOW_HOURS) {
        throw new ConflictException({
          code: 'DISPUTE_WINDOW_CLOSED',
          windowHours: DISPUTE_WINDOW_HOURS,
        });
      }

      const [row] = await this.txHost.db.$queryRaw<DisputeRow[]>`
        insert into disputes (job_id, raised_by, reason_code, description)
        values (${jobId}::uuid, ${user.userId}::uuid, ${dto.reasonCode}, ${dto.description})
        returning id, job_id, raised_by, reason_code, description, status, outcome,
                  created_at, resolved_at`;
      if (!row) throw new ConflictException({ code: 'DISPUTE_NOT_CREATED' });

      // Evidence already lives in the system — check-ins, photos, chat. The event
      // references it; copying it would give ops a second, staler truth (§13).
      await this.jobState.transition(jobId, 'DISPUTED', {
        actorType: user.businessId ? 'PROVIDER' : 'CUSTOMER',
        actorId: user.userId,
        reasonCode: dto.reasonCode,
        meta: { disputeId: row.id, photoIds: dto.photoIds },
      });

      return toView(row);
    });
  }

  /**
   * Ops arbitrates. Outcomes move credits through CreditsService.apply() like every
   * other mutation, each movement under its own key so an impatient double-click
   * cannot double-refund.
   */
  async resolve(id: string, dto: ResolveDispute, opsUserId: string): Promise<DisputeView> {
    return this.txHost.run(async () => {
      const [dispute] = await this.txHost.db.$queryRaw<DisputeRow[]>`
        select id, job_id, raised_by, reason_code, description, status, outcome,
               created_at, resolved_at
          from disputes where id = ${id}::uuid
         for update`;
      if (!dispute) throw new NotFoundException({ code: 'DISPUTE_NOT_FOUND' });
      if (dispute.status === 'RESOLVED') return toView(dispute);

      for (const [index, movement] of dto.creditMovements.entries()) {
        await this.credits.apply({
          businessId: movement.businessId,
          delta: movement.delta,
          reason: movement.reasonCode,
          jobId: dispute.job_id,
          actorUserId: opsUserId,
          note: dto.note,
          // ponytail: composed from the dispute id and the movement's position, because
          // core has no dispute-movement builder yet. Add one there if disputes grow a
          // second credit path.
          idempotencyKey: idempotency.adminAdjust(`dispute:${dispute.id}:${index}`),
        });
      }

      const [updated] = await this.txHost.db.$queryRaw<DisputeRow[]>`
        update disputes
           set status = 'RESOLVED', outcome = ${dto.outcome},
               resolved_by = ${opsUserId}::uuid, resolved_at = now()
         where id = ${id}::uuid
        returning id, job_id, raised_by, reason_code, description, status, outcome,
                  created_at, resolved_at`;
      if (!updated) throw new NotFoundException({ code: 'DISPUTE_NOT_FOUND' });

      await this.jobState.transition(dispute.job_id, 'CLOSED', {
        actorType: 'OPS',
        actorId: opsUserId,
        reasonCode: dto.outcome,
        meta: { disputeId: id, note: dto.note },
      });

      return toView(updated);
    });
  }

  /** `job_events` is the only record of when COMPLETED happened (§5). */
  private async completedAt(jobId: string): Promise<Date | null> {
    const [row] = await this.txHost.db.$queryRaw<{ completed_at: Date | null }[]>`
      select max(created_at) as completed_at
        from job_events
       where job_id = ${jobId}::uuid and to_status = 'COMPLETED'`;
    return row?.completed_at ?? null;
  }
}
