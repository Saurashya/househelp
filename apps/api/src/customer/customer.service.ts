import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost, isUniqueViolation } from '@househelp/db';
import { nextOccurrence } from '@househelp/core';
import type {
  CreateSubscription,
  CustomerProfileView,
  JobView,
  RaiseSos,
  RebookJob,
  SaveAddress,
  SavedAddressView,
  SubmitIdDocument,
  SubscriptionView,
} from '@househelp/contracts';
import { CatalogueService } from '../catalogue/catalogue.service';
import { JobsService } from '../jobs/jobs.service';
import type { AuthUser } from '../auth/jwt.strategy';

interface SavedAddressRow {
  id: string;
  label: string;
  landmark: string;
  ward: string;
  lat: number;
  lng: number;
}

interface SubscriptionRow {
  id: string;
  service_id: string;
  service_name: string;
  cadence: 'WEEKLY' | 'BIWEEKLY';
  weekday: number;
  start_at_local: string;
  locked_price_paisa: bigint;
  active: boolean;
  next_run_at: Date | null;
}

@Injectable()
export class CustomerService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly catalogue: CatalogueService,
    private readonly jobs: JobsService,
  ) {}

  async profile(userId: string): Promise<CustomerProfileView> {
    const [row] = await this.txHost.db.$queryRaw<
      {
        user_id: string;
        display_name: string;
        phone_e164: string;
        verified_at: Date | null;
        booking_privilege: CustomerProfileView['bookingPrivilege'];
        strike_weight: number;
      }[]
    >`
      select u.id as user_id, u.display_name, u.phone_e164,
             cp.verified_at,
             coalesce(cp.booking_privilege, 'FULL') as booking_privilege,
             (select coalesce(sum(weight), 0)::int from strikes s
               where s.subject_type = 'CUSTOMER' and s.subject_id = u.id
                 and s.created_at > now() - interval '60 days') as strike_weight
        from users u
        left join customer_profiles cp on cp.user_id = u.id
       where u.id = ${userId}::uuid`;
    if (!row) throw new NotFoundException({ code: 'USER_NOT_FOUND' });

    return {
      userId: row.user_id,
      displayName: row.display_name,
      phone: row.phone_e164,
      verified: row.verified_at !== null,
      bookingPrivilege: row.booking_privilege,
      activeStrikeWeight: row.strike_weight,
    };
  }

  /** PRD §10.1: ops verifies before the first booking; this only submits the document. */
  async submitIdDocument(userId: string, dto: SubmitIdDocument): Promise<void> {
    const [file] = await this.txHost.db.$queryRaw<{ kind: string; owner_user_id: string | null }[]>`
      select kind, owner_user_id from stored_files where id = ${dto.fileId}::uuid`;
    if (!file) throw new NotFoundException({ code: 'FILE_NOT_FOUND' });
    // Not trusting the id in the body: a file you did not upload is not your ID.
    if (file.kind !== 'ID_DOC' || file.owner_user_id !== userId) {
      throw new ConflictException({ code: 'INVALID_ID_DOCUMENT' });
    }

    await this.txHost.db.$executeRaw`
      insert into customer_profiles (user_id, id_doc_id)
      values (${userId}::uuid, ${dto.fileId}::uuid)
      on conflict (user_id) do update set id_doc_id = excluded.id_doc_id, verified_at = null`;
  }

  // ─── saved addresses ───────────────────────────────────────

  async listAddresses(userId: string): Promise<SavedAddressView[]> {
    const rows = await this.txHost.db.$queryRaw<SavedAddressRow[]>`
      select id, label, landmark, ward,
             st_y(point::geometry) as lat, st_x(point::geometry) as lng
        from saved_addresses where user_id = ${userId}::uuid order by label`;
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      landmark: r.landmark,
      ward: r.ward,
      lat: r.lat,
      lng: r.lng,
    }));
  }

  async saveAddress(userId: string, dto: SaveAddress): Promise<SavedAddressView> {
    try {
      const [row] = await this.txHost.db.$queryRaw<{ id: string }[]>`
        insert into saved_addresses (user_id, label, point, landmark, ward)
        values (${userId}::uuid, ${dto.label},
                st_setsrid(st_makepoint(${dto.lng}, ${dto.lat}), 4326)::geography,
                ${dto.landmark}, ${dto.ward})
        on conflict (user_id, label) do update
           set point = excluded.point, landmark = excluded.landmark, ward = excluded.ward
        returning id`;
      return { id: row!.id, ...dto };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({ code: 'ADDRESS_LABEL_EXISTS' });
    }
  }

  async deleteAddress(userId: string, id: string): Promise<void> {
    await this.txHost.db.$executeRaw`
      delete from saved_addresses where id = ${id}::uuid and user_id = ${userId}::uuid`;
  }

  // ─── rebook (PRD §9 layer 2) ───────────────────────────────

  /**
   * One tap, same service, same address, next slot. This is the layer that actually
   * beats leakage — an off-platform rebooking needs a phone call and a negotiation.
   */
  async rebook(sourceJobId: string, user: AuthUser, dto: RebookJob): Promise<JobView> {
    const source = await this.jobs.get(sourceJobId, user);
    if (source.lane !== 'EXPRESS') {
      throw new ConflictException({ code: 'REBOOK_EXPRESS_ONLY' });
    }

    const [row] = await this.txHost.db.$queryRaw<
      { service_id: string | null; lat: number; lng: number; requires_female_worker: boolean }[]
    >`
      select service_id, st_y(address_point::geometry) as lat,
             st_x(address_point::geometry) as lng, requires_female_worker
        from jobs where id = ${sourceJobId}::uuid`;
    if (!row?.service_id) throw new ConflictException({ code: 'REBOOK_UNAVAILABLE' });

    return this.jobs.createExpress(user.userId, {
      serviceId: row.service_id,
      scheduledStart: dto.scheduledStart,
      address: {
        lat: row.lat,
        lng: row.lng,
        landmark: source.landmark,
        ward: source.ward,
      },
      requiresFemaleWorker: row.requires_female_worker,
    });
  }

  // ─── subscriptions (PRD §9 layer 2) ────────────────────────

  async listSubscriptions(userId: string): Promise<SubscriptionView[]> {
    const rows = await this.txHost.db.$queryRaw<SubscriptionRow[]>`
      select s.id, s.service_id, sv.name as service_name, s.cadence, s.weekday,
             s.start_at_local, s.locked_price_paisa, s.active, s.next_run_at
        from subscriptions s
        join services sv on sv.id = s.service_id
       where s.customer_id = ${userId}::uuid
       order by s.created_at desc`;

    return rows.map((r) => ({
      id: r.id,
      serviceId: r.service_id,
      serviceName: r.service_name,
      cadence: r.cadence,
      weekday: r.weekday,
      startAtLocal: r.start_at_local,
      lockedPricePaisa: r.locked_price_paisa.toString(),
      active: r.active,
      nextRunAt: r.next_run_at?.toISOString() ?? null,
    }));
  }

  async createSubscription(userId: string, dto: CreateSubscription): Promise<SubscriptionView> {
    const nextRunAt = nextOccurrence(dto.weekday, dto.startAtLocal, new Date());

    // The price is locked at signup and never re-quoted — that is the whole point of
    // the feature. A surge rule that lands next month must not touch this customer.
    const snapshot = await this.catalogue.quote(dto.serviceId, nextRunAt);

    const [row] = await this.txHost.db.$queryRaw<{ id: string }[]>`
      insert into subscriptions (customer_id, service_id, cadence, weekday, start_at_local,
                                 locked_price_paisa, address_point, landmark, ward,
                                 requires_female_worker, next_run_at)
      values (${userId}::uuid, ${dto.serviceId}::uuid, ${dto.cadence}, ${dto.weekday},
              ${dto.startAtLocal}, ${BigInt(snapshot.total)},
              st_setsrid(st_makepoint(${dto.address.lng}, ${dto.address.lat}), 4326)::geography,
              ${dto.address.landmark}, ${dto.address.ward},
              ${dto.requiresFemaleWorker}, ${nextRunAt}::timestamptz)
      returning id`;

    const created = (await this.listSubscriptions(userId)).find((s) => s.id === row!.id);
    if (!created) throw new NotFoundException({ code: 'SUBSCRIPTION_NOT_FOUND' });
    return created;
  }

  async cancelSubscription(userId: string, id: string): Promise<void> {
    await this.txHost.db.$executeRaw`
      update subscriptions set active = false, next_run_at = null
       where id = ${id}::uuid and customer_id = ${userId}::uuid`;
  }

  // ─── SOS (PRD §10.2) ───────────────────────────────────────

  async raiseSos(userId: string, dto: RaiseSos): Promise<{ id: string }> {
    const lat = dto.point?.lat ?? null;
    const lng = dto.point?.lng ?? null;

    const [row] = await this.txHost.db.$queryRaw<{ id: string }[]>`
      insert into sos_alerts (raised_by_user_id, job_id, note, point)
      values (${userId}::uuid, ${dto.jobId ?? null}::uuid, ${dto.note ?? null},
              case when ${lng}::double precision is null then null
                   else st_setsrid(
                          st_makepoint(${lng}::double precision, ${lat}::double precision),
                          4326)::geography end)
      returning id`;
    return { id: row!.id };
  }
}
