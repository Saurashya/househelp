import { Injectable } from '@nestjs/common';
import { QueueService, QUEUE } from '@househelp/adapters';
import { creditCostFor, idempotency } from '@househelp/core';
import { isExclusionViolation, TransactionHost } from '@househelp/db';
import type { OfferView, PriceSnapshot } from '@househelp/contracts';
import { CreditsService } from '../credits/credits.service';
import { JobStateService } from '../jobs/job-state.service';
import {
  NoWorkerAvailableException,
  OfferExpiredException,
  OfferNoLongerValidException,
} from './assignment.errors';
import { RankingService } from './ranking.service';

interface AcceptedAttemptRow {
  id: string;
}

interface DeclinedAttemptRow {
  position: number;
}

interface OfferRow {
  attempt_id: string;
  job_id: string;
  category: string;
  ward: string;
  landmark: string;
  distance_m: number;
  scheduled_start: Date;
  scheduled_end: Date;
  price_snapshot: PriceSnapshot;
  requires_female_worker: boolean;
  expires_at: Date;
}

export interface AcceptResult {
  workerId: string;
  creditsCharged: number;
}

@Injectable()
export class AssignmentService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly credits: CreditsService,
    private readonly jobState: JobStateService,
    private readonly ranking: RankingService,
    private readonly queue: QueueService,
  ) {}

  async accept(
    jobId: string,
    businessId: string,
    actorUserId: string,
  ): Promise<AcceptResult> {
    return this.txHost.run(async () => {
      const db = this.txHost.db;
      const job = await this.jobState.lock(jobId);
      if (job.status !== 'ASSIGNING') throw new OfferNoLongerValidException();

      const [attempt] = await db.$queryRaw<AcceptedAttemptRow[]>`
        update assignment_attempts
           set status = 'ACCEPTED', responded_at = now()
         where job_id = ${jobId}::uuid and business_id = ${businessId}::uuid
           and status = 'OFFERED' and expires_at > now()
        returning id`;
      if (!attempt) throw new OfferExpiredException();

      const worker = await this.ranking.pickWorker(businessId, job);
      if (!worker) throw new NoWorkerAvailableException();

      const cost = creditCostFor(BigInt(job.priceSnapshot.total));
      await this.credits.apply({
        businessId,
        delta: -cost,
        reason: 'JOB_CHARGE',
        jobId,
        actorUserId,
        idempotencyKey: idempotency.jobCharge(jobId),
      });

      try {
        await db.job.update({
          where: { id: jobId },
          data: {
            assignedBusinessId: businessId,
            assignedWorkerId: worker.id,
            creditCost: cost,
            agreedPricePaisa: BigInt(job.priceSnapshot.total),
          },
        });
        await this.jobState.transition(jobId, 'ASSIGNED', {
          actorType: 'PROVIDER',
          actorId: actorUserId,
        });
      } catch (error) {
        if (isExclusionViolation(error)) throw new NoWorkerAvailableException();
        throw error;
      }

      await db.assignmentAttempt.updateMany({
        where: { jobId, status: 'QUEUED' },
        data: { status: 'VOID' },
      });

      return { workerId: worker.id, creditsCharged: cost };
    });
  }

  async decline(jobId: string, businessId: string): Promise<void> {
    const nextPosition = await this.txHost.run(async () => {
      const [attempt] = await this.txHost.db.$queryRaw<DeclinedAttemptRow[]>`
        update assignment_attempts
           set status = 'DECLINED', responded_at = now()
         where job_id = ${jobId}::uuid and business_id = ${businessId}::uuid
           and status = 'OFFERED'
        returning position`;
      if (!attempt) return null;

      const [next] = await this.txHost.db.$queryRaw<{ position: number }[]>`
        select position
          from assignment_attempts
         where job_id = ${jobId}::uuid and status = 'QUEUED'
           and position > ${attempt.position}
         order by position
         limit 1`;
      return next?.position ?? null;
    });

    if (nextPosition !== null) {
      await this.queue.send(QUEUE.assignmentOffer, { jobId, position: nextPosition });
    }
  }

  async listOffers(businessId: string): Promise<OfferView[]> {
    const rows = await this.txHost.db.$queryRaw<OfferRow[]>`
      select aa.id as attempt_id, j.id as job_id, j.category, j.ward, j.landmark,
             round(st_distance(pb.base_point, j.address_point))::int as distance_m,
             j.scheduled_start, j.scheduled_end, j.price_snapshot,
             j.requires_female_worker, aa.expires_at
        from assignment_attempts aa
        join jobs j on j.id = aa.job_id
        join provider_businesses pb on pb.id = aa.business_id
       where aa.business_id = ${businessId}::uuid
         and aa.status = 'OFFERED'
         and aa.expires_at > now()
       order by aa.expires_at`;

    return rows.map((row) => ({
      attemptId: row.attempt_id,
      jobId: row.job_id,
      category: row.category,
      ward: row.ward,
      landmark: row.landmark,
      distanceM: row.distance_m,
      scheduledStart: row.scheduled_start.toISOString(),
      scheduledEnd: row.scheduled_end.toISOString(),
      pricePaisa: row.price_snapshot.total,
      creditCost: creditCostFor(BigInt(row.price_snapshot.total)),
      requiresFemaleWorker: row.requires_female_worker,
      expiresAt: row.expires_at.toISOString(),
    }));
  }
}
