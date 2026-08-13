import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { creditCostFor } from '@househelp/core';
import type { LockedJob } from '../jobs/job-state.service';

export interface RankedCandidate {
  id: string;
  distM: number;
  quality: number;
  acceptance: number;
  loadToday: number;
  score: number;
}

export interface AvailableWorker {
  id: string;
}

@Injectable()
export class RankingService {
  constructor(private readonly txHost: TransactionHost) {}

  /** §9.1, kept as one parameterised query so every filter uses one DB snapshot. */
  rank(job: LockedJob): Promise<RankedCandidate[]> {
    const cost = creditCostFor(BigInt(job.priceSnapshot.total));

    return this.txHost.db.$queryRaw<RankedCandidate[]>`
      with weights as (
        select
          coalesce((select value::double precision from ranking_weights where key = 'rank.distance'), 0.35) as distance,
          coalesce((select value::double precision from ranking_weights where key = 'rank.quality'), 0.30) as quality,
          coalesce((select value::double precision from ranking_weights where key = 'rank.acceptance'), 0.20) as acceptance,
          coalesce((select value::double precision from ranking_weights where key = 'rank.load'), 0.15) as load
      ), candidates as (
        select
          pb.id,
          st_distance(pb.base_point, target.address_point)::double precision as dist_m,
          coalesce(q.composite::double precision, 4.0) as quality,
          coalesce(q.acceptance_rate::double precision, 0.8) as acceptance,
          (select count(*)::int from jobs j
            where j.assigned_business_id = pb.id
              and j.scheduled_start::date = ${job.scheduledStart}::date
              and j.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')) as load_today
        from provider_businesses pb
        cross join (select address_point from jobs where id = ${job.id}::uuid) target
        join business_services bs on bs.business_id = pb.id and bs.service_id = ${job.serviceId}::uuid
        left join provider_quality_scores q on q.business_id = pb.id
        join credit_accounts ca on ca.business_id = pb.id
        where pb.status = 'ACTIVE'
          and (pb.express_suspended_until is null or pb.express_suspended_until < now())
          and st_dwithin(pb.base_point, target.address_point, pb.service_radius_m)
          and ca.balance >= ${cost}
          and (${job.requiresFemaleWorker} = false or exists (
                select 1 from workers w
                 where w.business_id = pb.id and w.gender = 'F' and w.active))
          and not exists (
                select 1 from blocklist b
                 where b.customer_id = ${job.customerId}::uuid and b.business_id = pb.id)
          and not exists (
                select 1 from jobs j
                 where j.assigned_business_id = pb.id
                   and j.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')
                   and tstzrange(j.scheduled_start, j.scheduled_end, '[)')
                       && tstzrange(${job.scheduledStart}, ${job.scheduledEnd}, '[)'))
      )
      select c.id,
             c.dist_m as "distM",
             c.quality,
             c.acceptance,
             c.load_today as "loadToday",
             (w.distance * (1 - least(c.dist_m / 8000.0, 1))
              + w.quality * ((c.quality - 3.0) / 2.0)
              + w.acceptance * c.acceptance
              + w.load * (1 - least(c.load_today / 6.0, 1)))::double precision as score
        from candidates c
        cross join weights w
       order by score desc
       limit 10`;
  }

  async pickWorker(businessId: string, job: LockedJob): Promise<AvailableWorker | null> {
    const [worker] = await this.txHost.db.$queryRaw<AvailableWorker[]>`
      select w.id
        from workers w
       where w.business_id = ${businessId}::uuid
         and w.active
         and (${job.requiresFemaleWorker} = false or w.gender = 'F')
         and not exists (
               select 1 from jobs j
                where j.assigned_worker_id = w.id
                  and j.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')
                  and tstzrange(j.scheduled_start, j.scheduled_end, '[)')
                      && tstzrange(${job.scheduledStart}, ${job.scheduledEnd}, '[)'))
       order by w.id
       limit 1`;
    return worker ?? null;
  }
}
