import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isUniqueViolation, TransactionHost } from '@househelp/db';
import {
  JobRatingsView,
  ProviderPublicStats,
  type RatingDirection,
  type ReplyToReview,
  type SubmitRating,
} from '@househelp/contracts';
import type { AuthUser } from '../auth/jwt.strategy';
import { JobStateService } from '../jobs/job-state.service';
import { assertPolicy, directionFor } from './job-party';

/** §13 / PRD §12. Blind until both sides submit or 7 days pass. */
const BLIND_DAYS = 7;

const OTHER: Record<RatingDirection, RatingDirection> = { C2P: 'P2C', P2C: 'C2P' };

interface StatsRow {
  legal_name: string;
  jobs_completed: number;
  would_rebook_pct: number | null;
}

interface ReviewRow {
  stars: number;
  comment: string;
  created_at: Date;
  reply: string | null;
}

interface ReviewTargetRow {
  direction: RatingDirection;
  business_id: string | null;
}

@Injectable()
export class RatingsService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly jobState: JobStateService,
  ) {}

  /**
   * Direction is derived from who is calling, never from the body — a customer
   * submitting `P2C` would be rating themselves.
   */
  async rate(jobId: string, user: AuthUser, dto: SubmitRating): Promise<void> {
    await this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      assertPolicy(job, user, 'job:rate');
      const direction = directionFor(job, user);

      if (job.status !== 'COMPLETED' && job.status !== 'CLOSED') {
        throw new ConflictException({ code: 'JOB_NOT_RATEABLE', status: job.status });
      }

      const db = this.txHost.db;
      try {
        await db.rating.create({
          data: {
            jobId,
            direction,
            stars: dto.stars,
            onTime: dto.onTime,
            asDescribed: dto.asDescribed,
            wouldRebook: dto.wouldRebook,
            reasonCode: dto.reasonCode ?? null,
            comment: dto.comment ?? null,
          },
        });
      } catch (error) {
        // The unique index is the guarantee, not a pre-read — two tabs submitting at
        // once both pass a `findFirst` check.
        if (!isUniqueViolation(error)) throw error;
        throw new ConflictException({ code: 'ALREADY_RATED', direction });
      }

      // Both sides in: the blind period is over for both rows, in this transaction.
      const theirs = await db.rating.count({ where: { jobId, direction: OTHER[direction] } });
      if (theirs > 0) {
        await db.rating.updateMany({
          where: { jobId, visibleAt: null },
          data: { visibleAt: new Date() },
        });
      }
    });
  }

  async forJob(jobId: string, user: AuthUser): Promise<JobRatingsView> {
    const job = await this.jobState.find(jobId);
    assertPolicy(job, user, 'job:rate');
    const direction = directionFor(job, user);

    const rows = await this.txHost.db.rating.findMany({
      where: { jobId },
      select: {
        direction: true,
        stars: true,
        wouldRebook: true,
        comment: true,
        visibleAt: true,
      },
    });

    const mine = rows.find((r) => r.direction === direction);
    const theirs = rows.find((r) => r.direction === OTHER[direction]);
    const now = Date.now();

    return JobRatingsView.parse({
      jobId,
      mine: mine
        ? {
            direction,
            stars: mine.stars,
            wouldRebook: mine.wouldRebook,
            comment: mine.comment,
          }
        : null,
      // Still blind → null. Never a hidden-but-present object: a shape the client can
      // see is a shape the client can leak.
      theirs:
        theirs?.visibleAt && theirs.visibleAt.getTime() <= now
          ? {
              direction: OTHER[direction],
              stars: theirs.stars,
              wouldRebook: theirs.wouldRebook,
              comment: theirs.comment,
              visibleAt: theirs.visibleAt.toISOString(),
            }
          : null,
    });
  }

  /**
   * The other half of the blind rule (§13), for the worker cron. Completion time
   * comes from `job_events`, which is the only record of when COMPLETED happened.
   */
  async revealDueRatings(): Promise<number> {
    return this.txHost.db.$executeRaw`
      update ratings r
         set visible_at = now()
       where r.visible_at is null
         and exists (select 1
                       from job_events e
                      where e.job_id = r.job_id
                        and e.to_status = 'COMPLETED'
                        and e.created_at <= now() - make_interval(days => ${BLIND_DAYS}))`;
  }

  /**
   * The public provider card. `wouldRebookPct` is the published metric (PRD §12);
   * the internal composite drives §9.1 ranking and must never be selected here.
   */
  async providerStats(businessId: string): Promise<ProviderPublicStats> {
    const db = this.txHost.db;

    const [stats] = await db.$queryRaw<StatsRow[]>`
      select pb.legal_name,
             (select count(*)::int from jobs j
               where j.assigned_business_id = pb.id
                 and j.status in ('COMPLETED', 'CLOSED')) as jobs_completed,
             (select round(100.0 * avg(case when r.would_rebook then 1 else 0 end))::int
                from ratings r
                join jobs jr on jr.id = r.job_id
               where jr.assigned_business_id = pb.id
                 and r.direction = 'C2P'
                 and r.would_rebook is not null
                 and r.visible_at is not null
                 and r.visible_at <= now()) as would_rebook_pct
        from provider_businesses pb
       where pb.id = ${businessId}::uuid`;
    if (!stats) throw new NotFoundException({ code: 'BUSINESS_NOT_FOUND' });

    const reviews = await db.$queryRaw<ReviewRow[]>`
      select r.stars, r.comment, r.created_at, rr.body as reply
        from ratings r
        join jobs j on j.id = r.job_id
        left join review_replies rr on rr.rating_id = r.id
       where j.assigned_business_id = ${businessId}::uuid
         and r.direction = 'C2P'
         and r.comment is not null
         and length(btrim(r.comment)) > 0
         and r.visible_at is not null
         and r.visible_at <= now()
       order by r.created_at desc
       limit 50`;

    return ProviderPublicStats.parse({
      businessId,
      businessName: stats.legal_name,
      wouldRebookPct: stats.would_rebook_pct,
      jobsCompleted: stats.jobs_completed,
      reviews: reviews.map((r) => ({
        stars: r.stars,
        comment: r.comment,
        createdAt: r.created_at.toISOString(),
        reply: r.reply,
      })),
    });
  }

  /** One public reply per review, by the rated business only (PRD §12). */
  async replyToReview(ratingId: string, user: AuthUser, dto: ReplyToReview): Promise<void> {
    const [target] = await this.txHost.db.$queryRaw<ReviewTargetRow[]>`
      select r.direction, j.assigned_business_id as business_id
        from ratings r
        join jobs j on j.id = r.job_id
       where r.id = ${ratingId}::uuid`;
    if (!target) throw new NotFoundException({ code: 'RATING_NOT_FOUND' });

    // P2C is the provider rating the customer — there is nothing for them to reply to.
    if (target.direction !== 'C2P' || !user.businessId || target.business_id !== user.businessId) {
      throw new ForbiddenException({ code: 'NOT_THE_RATED_BUSINESS' });
    }

    try {
      await this.txHost.db.reviewReply.create({ data: { ratingId, body: dto.reply } });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({ code: 'REPLY_ALREADY_POSTED' });
    }
  }
}
