import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { QueueService, QUEUE } from '@househelp/adapters';
import {
  AwardBid,
  CreateQuoteJob,
  type BidStatus,
  type CustomerBidView,
  type JobView,
  type LeadView,
  type ProviderBidView,
  type SubmitBid,
  Uuid,
} from '@househelp/contracts';
import { creditCostFor, idempotency, privilegeForWeight } from '@househelp/core';
import { isExclusionViolation, isUniqueViolation, TransactionHost } from '@househelp/db';
import { z } from 'zod';
import { NoWorkerAvailableException } from '../assignment/assignment.errors';
import { RankingService } from '../assignment/ranking.service';
import { CreditsService } from '../credits/credits.service';
import { JobStateService } from '../jobs/job-state.service';
import { NotificationsService } from '../notifications/notifications.service';

export const CreateQuoteJobBody = CreateQuoteJob.extend({
  // The shared Sprint 9 contract currently omits this field. Keep the ownership-safe
  // compatibility extension here until packages/contracts can be corrected.
  photoIds: z
    .array(Uuid)
    .max(5)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, 'photoIds must be unique'),
}).superRefine((dto, ctx) => {
  if (dto.category.trim().toUpperCase() === 'REPAIR' && dto.photoIds.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['photoIds'],
      message: 'At least one photo is required for repair jobs.',
    });
  }
});
export type CreateQuoteJobBody = z.infer<typeof CreateQuoteJobBody>;

interface ServiceRow {
  id: string;
  category: string;
  duration_min: number;
}

interface OpenRow {
  bidding_closes_at: Date;
}

interface FanoutRow {
  business_id: string;
  phone_e164: string;
}

interface LeadRow {
  job_id: string;
  category: string;
  description: string;
  ward: string;
  landmark: string;
  distance_m: number;
  scheduled_start: Date;
  requires_female_worker: boolean;
  photo_ids: string[];
  bid_count: number;
  bidding_closes_at: Date | null;
  my_bid_id: string | null;
  my_bid_amount_paisa: bigint | null;
  my_bid_status: BidStatus | null;
}

interface ProviderBidRow {
  id: string;
  business_id: string;
  amount_paisa: bigint;
  status: BidStatus;
}

interface CustomerBidRow {
  id: string;
  business_id: string;
  business_name: string;
  amount_paisa: bigint;
  eta_note: string | null;
  status: BidStatus;
  would_rebook_pct: number | null;
  jobs_completed: number;
  created_at: Date;
}

interface QuoteJobViewRow {
  id: string;
  lane: JobView['lane'];
  status: JobView['status'];
  category: string;
  landmark: string;
  ward: string;
  scheduled_start: Date;
  scheduled_end: Date;
  price_snapshot: JobView['priceSnapshot'];
  agreed_price_paisa: bigint | null;
  bidding_closes_at: Date | null;
  created_at: Date;
  worker_first_name: string | null;
  worker_last_initial: string | null;
  worker_photo_url: string | null;
}

export interface AwardResult {
  creditsCharged: number;
}

const QUOTE_PRICE_SNAPSHOT = {
  base: '0',
  multiplier: '1.00',
  ruleLabel: null,
  total: '0',
} as const;

const toProviderBidView = (
  bid: ProviderBidRow,
  viewerBusinessId: string,
): ProviderBidView =>
  bid.business_id === viewerBusinessId
    ? {
        id: bid.id,
        mine: true,
        amountPaisa: bid.amount_paisa.toString(),
        status: bid.status,
      }
    : { id: bid.id, mine: false, status: bid.status };

const toQuoteJobView = (row: QuoteJobViewRow): JobView => ({
  id: row.id,
  lane: row.lane,
  status: row.status,
  category: row.category,
  landmark: row.landmark,
  ward: row.ward,
  scheduledStart: row.scheduled_start.toISOString(),
  scheduledEnd: row.scheduled_end.toISOString(),
  priceSnapshot: row.price_snapshot,
  agreedPricePaisa:
    row.agreed_price_paisa === null ? null : row.agreed_price_paisa.toString(),
  assignedWorker: row.worker_first_name
    ? {
        firstName: row.worker_first_name,
        lastInitial: row.worker_last_initial ?? '·',
        photoUrl: row.worker_photo_url,
      }
    : null,
  biddingClosesAt: row.bidding_closes_at?.toISOString() ?? null,
  createdAt: row.created_at.toISOString(),
});

@Injectable()
export class BiddingService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly jobState: JobStateService,
    private readonly credits: CreditsService,
    private readonly ranking: RankingService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
  ) {}

  async createQuote(customerId: string, dto: CreateQuoteJobBody): Promise<JobView> {
    await this.assertMayPostQuote(customerId);
    if (dto.category.trim().toUpperCase() === 'REPAIR' && dto.photoIds.length === 0) {
      throw new BadRequestException({ code: 'REPAIR_PHOTO_REQUIRED' });
    }

    const service = await this.resolveService(dto.serviceId, dto.category);
    const category = service?.category ?? dto.category.trim().toUpperCase();
    const start = new Date(dto.scheduledStart);
    const end = new Date(start.getTime() + (service?.duration_min ?? 60) * 60_000);

    const jobId = await this.txHost.run(async () => {
      const [row] = await this.txHost.db.$queryRaw<{ id: string }[]>`
        insert into jobs
          (lane, status, customer_id, service_id, category, address_point,
           landmark, ward, requires_female_worker, scheduled_start, scheduled_end,
           price_snapshot)
        values
          ('QUOTE', 'DRAFT', ${customerId}::uuid, ${service?.id ?? null}::uuid,
           ${category},
           st_setsrid(st_makepoint(${dto.address.lng}, ${dto.address.lat}), 4326)::geography,
           ${dto.address.landmark}, ${dto.address.ward}, ${dto.requiresFemaleWorker},
           ${start}, ${end}, ${JSON.stringify(QUOTE_PRICE_SNAPSHOT)}::jsonb)
        returning id`;
      if (!row) throw new ConflictException({ code: 'QUOTE_CREATE_FAILED' });

      if (dto.photoIds.length > 0) {
        const attached = await this.txHost.db.storedFile.updateMany({
          where: {
            id: { in: dto.photoIds },
            ownerUserId: customerId,
            jobId: null,
            kind: 'JOB_BEFORE',
          },
          data: { jobId: row.id },
        });
        if (attached.count !== dto.photoIds.length) {
          throw new BadRequestException({ code: 'INVALID_JOB_PHOTO' });
        }
      }

      await this.jobState.transition(row.id, 'POSTED', {
        actorType: 'CUSTOMER',
        actorId: customerId,
        meta: { description: dto.description },
      });
      return row.id;
    });

    await this.open(jobId);
    return this.getQuoteJob(jobId, customerId);
  }

  async open(jobId: string): Promise<Date> {
    const closesAt = await this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      if (job.status !== 'POSTED' || job.lane !== 'QUOTE') {
        throw new ConflictException({ code: 'QUOTE_NOT_POSTED' });
      }

      const [row] = await this.txHost.db.$queryRaw<OpenRow[]>`
        update jobs
           set bidding_closes_at = now() + interval '12 hours'
         where id = ${jobId}::uuid
        returning bidding_closes_at`;
      if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });

      await this.jobState.transition(jobId, 'BIDDING', { actorType: 'SYSTEM' });
      await this.fanOutToMatchingProviders(jobId);
      return row.bidding_closes_at;
    });

    // pg-boss uses its own connection, so scheduling belongs after commit.
    await this.queue.sendAt(QUEUE.biddingClose, { jobId }, closesAt);
    return closesAt;
  }

  async listLeads(businessId: string): Promise<LeadView[]> {
    const rows = await this.txHost.db.$queryRaw<LeadRow[]>`
      select j.id as job_id,
             j.category,
             coalesce((
               select e.meta->>'description'
                 from job_events e
                where e.job_id = j.id and e.to_status = 'POSTED'
                order by e.id
                limit 1
             ), '') as description,
             j.ward,
             j.landmark,
             round(st_distance(pb.base_point, j.address_point))::int as distance_m,
             j.scheduled_start,
             j.requires_female_worker,
             coalesce(array(
               select sf.id::text from stored_files sf
                where sf.job_id = j.id and sf.kind = 'JOB_BEFORE'
                order by sf.created_at
             ), array[]::text[]) as photo_ids,
             (select count(*)::int from bids b where b.job_id = j.id) as bid_count,
             j.bidding_closes_at,
             mine.id as my_bid_id,
             mine.amount_paisa as my_bid_amount_paisa,
             mine.status as my_bid_status
        from jobs j
        join provider_businesses pb on pb.id = ${businessId}::uuid
        join credit_accounts ca on ca.business_id = pb.id
        left join bids mine on mine.job_id = j.id and mine.business_id = pb.id
       where j.lane = 'QUOTE'
         and j.status = 'BIDDING'
         and j.bidding_closes_at > now()
         and pb.status = 'ACTIVE'
         and (pb.express_suspended_until is null or pb.express_suspended_until < now())
         and st_dwithin(pb.base_point, j.address_point, pb.service_radius_m)
         and ca.balance >= ${creditCostFor(0n)}
         and exists (
               select 1
                 from business_services bs
                 join services s on s.id = bs.service_id
                where bs.business_id = pb.id
                  and ((j.service_id is not null and bs.service_id = j.service_id)
                    or (j.service_id is null and s.category = j.category)))
         and (j.requires_female_worker = false or exists (
               select 1 from workers w
                where w.business_id = pb.id and w.gender = 'F' and w.active))
         and not exists (
               select 1 from blocklist bl
                where bl.customer_id = j.customer_id and bl.business_id = pb.id)
         and not exists (
               select 1 from jobs assigned
                where assigned.assigned_business_id = pb.id
                  and assigned.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')
                  and tstzrange(assigned.scheduled_start, assigned.scheduled_end, '[)')
                      && tstzrange(j.scheduled_start, j.scheduled_end, '[)'))
       order by j.created_at desc`;

    return rows.map((row) => ({
      jobId: row.job_id,
      category: row.category,
      description: row.description,
      ward: row.ward,
      landmark: row.landmark,
      distanceM: row.distance_m,
      scheduledStart: row.scheduled_start.toISOString(),
      requiresFemaleWorker: row.requires_female_worker,
      photoIds: row.photo_ids,
      bidCount: row.bid_count,
      biddingClosesAt: row.bidding_closes_at?.toISOString() ?? null,
      myBid:
        row.my_bid_id && row.my_bid_amount_paisa !== null && row.my_bid_status
          ? {
              id: row.my_bid_id,
              amountPaisa: row.my_bid_amount_paisa.toString(),
              status: row.my_bid_status,
            }
          : null,
    }));
  }

  async submitBid(jobId: string, businessId: string, dto: SubmitBid): Promise<void> {
    const amountPaisa = BigInt(dto.amountPaisa);
    if (amountPaisa <= 0n || amountPaisa > 9_223_372_036_854_775_807n) {
      throw new BadRequestException({ code: 'INVALID_BID_AMOUNT' });
    }
    try {
      await this.writeBid(jobId, businessId, amountPaisa, dto.etaNote);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Prisma's non-native upsert path can race. The failed transaction is gone;
      // one clean retry sees the now-existing row and takes the update branch.
      await this.writeBid(jobId, businessId, amountPaisa, dto.etaNote);
    }
  }

  async listProviderBids(
    jobId: string,
    viewerBusinessId: string,
  ): Promise<ProviderBidView[]> {
    await this.jobState.find(jobId);
    const rows = await this.txHost.db.$queryRaw<ProviderBidRow[]>`
      select id, business_id, amount_paisa, status
        from bids
       where job_id = ${jobId}::uuid
       order by created_at, id`;
    return rows.map((bid) => toProviderBidView(bid, viewerBusinessId));
  }

  async listCustomerBids(jobId: string, customerId: string): Promise<CustomerBidView[]> {
    const job = await this.jobState.find(jobId);
    if (job.customerId !== customerId) throw new ForbiddenException();

    const rows = await this.txHost.db.$queryRaw<CustomerBidRow[]>`
      select b.id,
             b.business_id,
             pb.legal_name as business_name,
             b.amount_paisa,
             b.eta_note,
             b.status,
             case when q.rebook_rate is null then null
                  else round(q.rebook_rate * 100)::int end as would_rebook_pct,
             (select count(*)::int
                from jobs completed
               where completed.assigned_business_id = pb.id
                 and completed.status in ('COMPLETED','CLOSED')) as jobs_completed,
             b.created_at
        from bids b
        join provider_businesses pb on pb.id = b.business_id
        left join provider_quality_scores q on q.business_id = pb.id
       where b.job_id = ${jobId}::uuid
       order by b.amount_paisa, b.created_at`;

    return rows.map((row) => ({
      id: row.id,
      businessId: row.business_id,
      businessName: row.business_name,
      amountPaisa: row.amount_paisa.toString(),
      etaNote: row.eta_note,
      status: row.status,
      wouldRebookPct: row.would_rebook_pct,
      jobsCompleted: row.jobs_completed,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async award(
    jobId: string,
    customerId: string,
    actorUserId: string,
    dto: AwardBid,
  ): Promise<AwardResult> {
    return this.txHost.run(async () => {
      const db = this.txHost.db;
      const job = await this.jobState.lock(jobId);
      if (job.customerId !== customerId) throw new ForbiddenException();

      const bid = await db.bid.findFirst({
        where: { id: dto.bidId, jobId },
        select: { id: true, businessId: true, amountPaisa: true, status: true },
      });
      if (!bid) throw new NotFoundException({ code: 'BID_NOT_FOUND' });

      if (
        job.status === 'ASSIGNED' &&
        job.assignedBusinessId === bid.businessId &&
        bid.status === 'WON'
      ) {
        const [charged] = await db.$queryRaw<{ credit_cost: number }[]>`
          select credit_cost from jobs where id = ${jobId}::uuid`;
        return { creditsCharged: charged?.credit_cost ?? creditCostFor(bid.amountPaisa) };
      }
      if (job.status !== 'BIDDING') {
        throw new ConflictException({ code: 'BIDDING_NOT_ACTIVE' });
      }
      if (bid.status !== 'ACTIVE') {
        throw new ConflictException({ code: 'BID_NOT_ACTIVE' });
      }

      const worker = await this.ranking.pickWorker(bid.businessId, job);
      if (!worker) throw new NoWorkerAvailableException();

      const cost = creditCostFor(bid.amountPaisa);
      await this.credits.apply({
        businessId: bid.businessId,
        delta: -cost,
        reason: 'JOB_CHARGE',
        jobId,
        actorUserId,
        idempotencyKey: idempotency.jobCharge(jobId),
      });

      await this.jobState.transition(jobId, 'AWARDED', {
        actorType: 'CUSTOMER',
        actorId: actorUserId,
      });
      try {
        await db.job.update({
          where: { id: jobId },
          data: {
            assignedBusinessId: bid.businessId,
            assignedWorkerId: worker.id,
            agreedPricePaisa: bid.amountPaisa,
            creditCost: cost,
          },
        });
        await this.jobState.transition(jobId, 'ASSIGNED', {
          actorType: 'CUSTOMER',
          actorId: actorUserId,
        });
      } catch (error) {
        if (isExclusionViolation(error)) throw new NoWorkerAvailableException();
        throw error;
      }

      await db.bid.update({ where: { id: bid.id }, data: { status: 'WON' } });
      await db.bid.updateMany({
        where: { jobId, id: { not: bid.id }, status: 'ACTIVE' },
        data: { status: 'LOST' },
      });
      return { creditsCharged: cost };
    });
  }

  /** Worker entrypoint for QUEUE.biddingClose. Safe to call more than once. */
  async closeBidding(jobId: string): Promise<void> {
    await this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      if (job.status !== 'BIDDING') return;

      const [state] = await this.txHost.db.$queryRaw<
        { bid_count: number; due: boolean }[]
      >`
        select (select count(*)::int from bids b where b.job_id = j.id) as bid_count,
               j.bidding_closes_at <= now() as due
          from jobs j
         where j.id = ${jobId}::uuid`;
      if (!state || (!state.due && state.bid_count < 5)) return;

      if (state.bid_count > 0) {
        await this.txHost.db.$executeRaw`
          update jobs
             set bidding_closes_at = least(bidding_closes_at, now())
           where id = ${jobId}::uuid`;
        return;
      }

      await this.jobState.transition(jobId, 'EXPIRED', {
        actorType: 'SYSTEM',
        reasonCode: 'NO_BIDS',
      });
      const [customer] = await this.txHost.db.$queryRaw<
        { phone_e164: string; express_service_id: string | null }[]
      >`
        select u.phone_e164,
               (select s.id::text
                  from services s
                 where s.active and s.category = j.category and s.lane in ('EXPRESS','BOTH')
                 order by (s.id = j.service_id) desc, s.base_price_paisa, s.id
                 limit 1) as express_service_id
          from jobs j
          join users u on u.id = j.customer_id
         where j.id = ${jobId}::uuid`;
      if (customer) {
        await this.notifications.enqueue(customer.phone_e164, 'SLOT_UNAVAILABLE', {
          jobId,
          expressServiceId: customer.express_service_id ?? '',
        });
      }
    });
  }

  private async writeBid(
    jobId: string,
    businessId: string,
    amountPaisa: bigint,
    etaNote?: string,
  ): Promise<void> {
    await this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      const [window] = await this.txHost.db.$queryRaw<{ open: boolean }[]>`
        select status = 'BIDDING' and bidding_closes_at > now() as open
          from jobs
         where id = ${jobId}::uuid`;
      if (job.status !== 'BIDDING' || !window?.open) {
        throw new ConflictException({ code: 'BIDDING_CLOSED' });
      }
      if (!(await this.isMatchingProvider(jobId, businessId, creditCostFor(amountPaisa)))) {
        throw new NotFoundException({ code: 'LEAD_NOT_AVAILABLE' });
      }

      await this.txHost.db.bid.upsert({
        where: { jobId_businessId: { jobId, businessId } },
        create: {
          jobId,
          businessId,
          amountPaisa,
          etaNote: etaNote ?? null,
        },
        update: {
          amountPaisa,
          etaNote: etaNote ?? null,
          status: 'ACTIVE',
          createdAt: new Date(),
        },
      });

      const count = await this.txHost.db.bid.count({ where: { jobId } });
      if (count >= 5) {
        // Close under the same job lock. A sixth provider cannot slip in while the
        // immediate worker message is waiting on its own connection.
        await this.txHost.db.$executeRaw`
          update jobs set bidding_closes_at = least(bidding_closes_at, now())
           where id = ${jobId}::uuid`;
      }
    });

    const [count] = await this.txHost.db.$queryRaw<{ bid_count: number }[]>`
      select count(*)::int as bid_count from bids where job_id = ${jobId}::uuid`;
    if ((count?.bid_count ?? 0) >= 5) {
      await this.queue.send(QUEUE.biddingClose, { jobId });
    }
  }

  private async fanOutToMatchingProviders(jobId: string): Promise<void> {
    const matches = await this.matchingProviders(jobId);
    for (const match of matches) {
      await this.notifications.enqueue(match.phone_e164, 'OFFER_RECEIVED', { jobId });
    }
  }

  /** §9.1 filters only: deliberately no quality score, weights, ordering, or limit. */
  private matchingProviders(
    jobId: string,
    creditCost = creditCostFor(0n),
  ): Promise<FanoutRow[]> {
    return this.txHost.db.$queryRaw<FanoutRow[]>`
      select pb.id as business_id, u.phone_e164
        from provider_businesses pb
        join users u on u.id = pb.owner_user_id
        join credit_accounts ca on ca.business_id = pb.id
        cross join (select * from jobs where id = ${jobId}::uuid) target
       where pb.status = 'ACTIVE'
         and (pb.express_suspended_until is null or pb.express_suspended_until < now())
         and st_dwithin(pb.base_point, target.address_point, pb.service_radius_m)
         and ca.balance >= ${creditCost}
         and exists (
               select 1
                 from business_services bs
                 join services s on s.id = bs.service_id
                where bs.business_id = pb.id
                  and ((target.service_id is not null and bs.service_id = target.service_id)
                    or (target.service_id is null and s.category = target.category)))
         and (target.requires_female_worker = false or exists (
               select 1 from workers w
                where w.business_id = pb.id and w.gender = 'F' and w.active))
         and not exists (
               select 1 from blocklist bl
                where bl.customer_id = target.customer_id and bl.business_id = pb.id)
         and not exists (
               select 1 from jobs assigned
                where assigned.assigned_business_id = pb.id
                  and assigned.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')
                  and tstzrange(assigned.scheduled_start, assigned.scheduled_end, '[)')
                      && tstzrange(target.scheduled_start, target.scheduled_end, '[)'))`;
  }

  private async isMatchingProvider(
    jobId: string,
    businessId: string,
    creditCost: number,
  ): Promise<boolean> {
    const matches = await this.matchingProviders(jobId, creditCost);
    return matches.some((match) => match.business_id === businessId);
  }

  private async resolveService(
    serviceId: string | undefined,
    requestedCategory: string,
  ): Promise<ServiceRow | null> {
    if (!serviceId) return null;
    const [service] = await this.txHost.db.$queryRaw<ServiceRow[]>`
      select id, category, duration_min
        from services
       where id = ${serviceId}::uuid and active and lane in ('QUOTE','BOTH')`;
    if (!service) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND' });
    if (service.category.toUpperCase() !== requestedCategory.trim().toUpperCase()) {
      throw new BadRequestException({ code: 'SERVICE_CATEGORY_MISMATCH' });
    }
    return service;
  }

  /** §12 gate: QUOTE_ONLY may post here; only SUSPENDED is refused. */
  private async assertMayPostQuote(customerId: string): Promise<void> {
    const [row] = await this.txHost.db.$queryRaw<{ weight: number }[]>`
      select coalesce(sum(weight), 0)::int as weight
        from strikes
       where subject_type = 'CUSTOMER' and subject_id = ${customerId}::uuid
         and created_at > now() - interval '60 days'`;
    if (privilegeForWeight(row?.weight ?? 0) === 'SUSPENDED') {
      throw new ForbiddenException({ code: 'BOOKING_SUSPENDED', privilege: 'SUSPENDED' });
    }
  }

  private async getQuoteJob(jobId: string, customerId: string): Promise<JobView> {
    const [row] = await this.txHost.db.$queryRaw<QuoteJobViewRow[]>`
      select j.id, j.lane, j.status, j.category, j.landmark, j.ward,
             j.scheduled_start, j.scheduled_end, j.price_snapshot,
             j.agreed_price_paisa, j.bidding_closes_at, j.created_at,
             w.first_name as worker_first_name,
             w.last_initial as worker_last_initial,
             case when w.photo_file_id is null then null
                  else '/files/' || w.photo_file_id end as worker_photo_url
        from jobs j
        left join workers w on w.id = j.assigned_worker_id
       where j.id = ${jobId}::uuid and j.customer_id = ${customerId}::uuid`;
    if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });
    return toQuoteJobView(row);
  }
}
