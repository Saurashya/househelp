import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { QueueService, QUEUE } from '@househelp/adapters';
import { privilegeForWeight } from '@househelp/core';
import type { CancelJob, CreateExpressJob, JobView } from '@househelp/contracts';
import { CatalogueService } from '../catalogue/catalogue.service';
import { can } from '../auth/policy/can';
import type { AuthUser } from '../auth/jwt.strategy';
import { JobStateService } from './job-state.service';

interface JobViewRow {
  id: string;
  lane: JobView['lane'];
  status: JobView['status'];
  customer_id: string;
  assigned_business_id: string | null;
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

/** §16: the customer never sees a worker surname, only an initial. */
const toView = (r: JobViewRow): JobView => ({
  id: r.id,
  lane: r.lane,
  status: r.status,
  category: r.category,
  landmark: r.landmark,
  ward: r.ward,
  scheduledStart: r.scheduled_start.toISOString(),
  scheduledEnd: r.scheduled_end.toISOString(),
  priceSnapshot: r.price_snapshot,
  agreedPricePaisa: r.agreed_price_paisa === null ? null : r.agreed_price_paisa.toString(),
  assignedWorker: r.worker_first_name
    ? {
        firstName: r.worker_first_name,
        lastInitial: r.worker_last_initial ?? '·',
        photoUrl: r.worker_photo_url,
      }
    : null,
  biddingClosesAt: r.bidding_closes_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
});

@Injectable()
export class JobsService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly catalogue: CatalogueService,
    private readonly jobState: JobStateService,
    private readonly queue: QueueService,
  ) {}

  /**
   * The booking write. The price snapshot and the slot are both derived server-side
   * — a client-supplied total or duration is a client-supplied discount (§11.1).
   */
  async createExpress(customerId: string, dto: CreateExpressJob): Promise<JobView> {
    await this.assertMayBookExpress(customerId);

    const start = new Date(dto.scheduledStart);
    const slot = await this.catalogue.slotFor(dto.serviceId, start);
    const snapshot = await this.catalogue.quote(dto.serviceId, start);

    const jobId = await this.txHost.run(async () => {
      const [row] = await this.txHost.db.$queryRaw<{ id: string }[]>`
        insert into jobs (lane, status, customer_id, service_id, category, address_point,
                          landmark, ward, requires_female_worker,
                          scheduled_start, scheduled_end, price_snapshot)
        select 'EXPRESS', 'DRAFT', ${customerId}::uuid, ${dto.serviceId}::uuid, s.category,
               st_setsrid(st_makepoint(${dto.address.lng}, ${dto.address.lat}), 4326)::geography,
               ${dto.address.landmark}, ${dto.address.ward}, ${dto.requiresFemaleWorker},
               ${slot.start}::timestamptz, ${slot.end}::timestamptz,
               ${JSON.stringify(snapshot)}::jsonb
          from services s where s.id = ${dto.serviceId}::uuid
        returning id`;
      if (!row) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND' });

      await this.jobState.transition(row.id, 'REQUESTED', {
        actorType: 'CUSTOMER',
        actorId: customerId,
      });
      return row.id;
    });

    // After commit, never inside it: pg-boss writes on its own connection, so a job
    // enqueued in a transaction that then rolls back starts a cascade for a job that
    // does not exist.
    await this.queue.send(QUEUE.assignmentStart, { jobId });

    return this.get(jobId, { userId: customerId, role: 'CUSTOMER' });
  }

  async get(jobId: string, user: AuthUser): Promise<JobView> {
    const [row] = await this.txHost.db.$queryRaw<JobViewRow[]>`
      select j.id, j.lane, j.status, j.customer_id, j.assigned_business_id, j.category,
             j.landmark, j.ward, j.scheduled_start, j.scheduled_end, j.price_snapshot,
             j.agreed_price_paisa, j.bidding_closes_at, j.created_at,
             w.first_name as worker_first_name, w.last_initial as worker_last_initial,
             case when w.photo_file_id is null then null
                  else '/files/' || w.photo_file_id end as worker_photo_url
        from jobs j
        left join workers w on w.id = j.assigned_worker_id
       where j.id = ${jobId}::uuid`;
    if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });

    // §14.5: ownership is decided here, once the row is loaded — the guard only did
    // the coarse pass.
    if (
      !can(user, 'job:read', {
        params: { id: jobId },
        ownerUserId: row.customer_id,
        ...(row.assigned_business_id ? { ownerBusinessId: row.assigned_business_id } : {}),
      })
    ) {
      throw new ForbiddenException();
    }
    return toView(row);
  }

  async listForCustomer(customerId: string): Promise<JobView[]> {
    const rows = await this.txHost.db.$queryRaw<JobViewRow[]>`
      select j.id, j.lane, j.status, j.customer_id, j.assigned_business_id, j.category,
             j.landmark, j.ward, j.scheduled_start, j.scheduled_end, j.price_snapshot,
             j.agreed_price_paisa, j.bidding_closes_at, j.created_at,
             w.first_name as worker_first_name, w.last_initial as worker_last_initial,
             case when w.photo_file_id is null then null
                  else '/files/' || w.photo_file_id end as worker_photo_url
        from jobs j
        left join workers w on w.id = j.assigned_worker_id
       where j.customer_id = ${customerId}::uuid
       order by j.created_at desc
       limit 50`;
    return rows.map(toView);
  }

  /**
   * ponytail: cancelling moves the state machine and kills the live offers. Strikes
   * and the provider refund are §12 trust mechanics and land with sprint 8 — the
   * ledger side needs the strike table populated to justify a refund.
   */
  async cancelByCustomer(jobId: string, user: AuthUser, dto: CancelJob): Promise<void> {
    await this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      if (job.customerId !== user.userId) throw new ForbiddenException();

      await this.jobState.transition(jobId, 'CANCELLED_BY_CUSTOMER', {
        actorType: 'CUSTOMER',
        actorId: user.userId,
        reasonCode: 'CUSTOMER_CANCEL',
        meta: { reason: dto.reason },
      });
      // Offers still in flight must stop being acceptable the moment the job dies.
      await this.txHost.db.assignmentAttempt.updateMany({
        where: { jobId, status: { in: ['QUEUED', 'OFFERED'] } },
        data: { status: 'VOID' },
      });
    });
  }

  /** §12 privilege gate, evaluated synchronously at booking time. */
  private async assertMayBookExpress(customerId: string): Promise<void> {
    const [row] = await this.txHost.db.$queryRaw<{ weight: number }[]>`
      select coalesce(sum(weight), 0)::int as weight
        from strikes
       where subject_type = 'CUSTOMER' and subject_id = ${customerId}::uuid
         and created_at > now() - interval '60 days'`;

    const privilege = privilegeForWeight(row?.weight ?? 0);
    if (privilege !== 'FULL') {
      throw new ForbiddenException({
        code: privilege === 'SUSPENDED' ? 'BOOKING_SUSPENDED' : 'EXPRESS_NOT_AVAILABLE',
        privilege,
      });
    }
  }
}
