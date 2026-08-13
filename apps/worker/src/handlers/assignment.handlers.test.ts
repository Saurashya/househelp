import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule, PrismaService } from '@househelp/db';
import { QueueService } from '@househelp/adapters';
import { AssignmentModule, JobsModule, NotificationsModule } from '@househelp/api';
import { AssignmentHandlers } from './assignment.handlers';

/**
 * The cascade is a chain of compare-and-swaps across three queue messages, and
 * every interesting failure is a race or a state-machine order mistake. Only a real
 * database shows those.
 */
const sent: { name: string; data: unknown; at?: Date }[] = [];

@Global()
@Module({
  providers: [
    {
      provide: QueueService,
      useValue: {
        // The handlers under test ARE the consumers, so work() must not subscribe —
        // it would race the assertions. Sends are recorded instead.
        work: () => Promise.resolve('noop'),
        send: (name: string, data: unknown) => {
          sent.push({ name, data });
          return Promise.resolve('id');
        },
        sendAt: (name: string, data: unknown, at: Date) => {
          sent.push({ name, data, at });
          return Promise.resolve('id');
        },
      },
    },
  ],
  exports: [QueueService],
})
class FakeQueueModule {}

let moduleRef: TestingModule;
let handlers: AssignmentHandlers;
const prisma = new PrismaService();

const ids = {
  customer: randomUUID(),
  owners: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
  businesses: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
  service: randomUUID(),
};
const jobIds: string[] = [];

/** Kathmandu, roughly Baluwatar — every fixture business sits on the same point. */
const POINT = 'st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography';

async function seedBusiness(index: number): Promise<void> {
  const ownerId = ids.owners[index]!;
  const businessId = ids.businesses[index]!;

  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${ownerId}::uuid, ${`+97798${String(Date.now()).slice(-6)}${index}`},
            'PROVIDER_ADMIN', ${`Cascade owner ${index}`}, 'ACTIVE')`;
  await prisma.$executeRawUnsafe(
    `insert into provider_businesses (id, legal_name, pan, owner_user_id, base_point,
                                      service_radius_m, status)
     values ($1::uuid, $2, $3, $4::uuid, ${POINT}, 20000, 'ACTIVE')`,
    businessId,
    `Cascade business ${index}`,
    `CASCADE-${Date.now()}-${index}`,
    ownerId,
  );
  await prisma.$executeRaw`
    insert into business_services (business_id, service_id)
    values (${businessId}::uuid, ${ids.service}::uuid)`;
  await prisma.$executeRaw`
    insert into credit_accounts (business_id, billing_mode, balance, credit_limit)
    values (${businessId}::uuid, 'PREPAID', 500, 0)`;
  await prisma.$executeRaw`
    insert into workers (business_id, first_name, last_initial, gender, active)
    values (${businessId}::uuid, ${`Worker${index}`}, 'K', 'F', true)`;
}

async function createRequestedJob(startIso: string): Promise<string> {
  const [row] = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `insert into jobs (lane, status, customer_id, service_id, category, address_point,
                       landmark, ward, requires_female_worker,
                       scheduled_start, scheduled_end, price_snapshot)
     values ('EXPRESS', 'REQUESTED', $1::uuid, $2::uuid, 'CLEANING', ${POINT},
             'Cascade landmark', '4', false, $3::timestamptz,
             $3::timestamptz + interval '90 minutes',
             '{"base":"150000","multiplier":"1.00","ruleLabel":null,"total":"150000"}'::jsonb)
     returning id`,
    ids.customer,
    ids.service,
    startIso,
  );
  const id = row!.id;
  jobIds.push(id);
  return id;
}

const statuses = (jobId: string) =>
  prisma.$queryRaw<{ position: number; status: string }[]>`
    select position, status from assignment_attempts
     where job_id = ${jobId}::uuid order by position`;

const jobStatus = async (jobId: string) => {
  const [row] = await prisma.$queryRaw<{ status: string }[]>`
    select status from jobs where id = ${jobId}::uuid`;
  return row?.status;
};

beforeAll(async () => {
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      PrismaModule,
      FakeQueueModule,
      JobsModule,
      AssignmentModule,
      NotificationsModule,
    ],
    providers: [AssignmentHandlers],
  }).compile();
  // init() would fire onApplicationBootstrap and subscribe the real handlers.
  handlers = moduleRef.get(AssignmentHandlers);

  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${ids.customer}::uuid, ${`+97798${String(Date.now()).slice(-7)}`},
            'CUSTOMER', 'Cascade customer', 'ACTIVE')`;
  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min, lane)
    values (${ids.service}::uuid, 'CLEANING', ${`Cascade clean ${Date.now()}`},
            150000, 90, 'EXPRESS')`;
  for (let i = 0; i < ids.businesses.length; i += 1) await seedBusiness(i);
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(
    'alter table job_events disable trigger job_events_no_update_or_delete',
  );
  for (const jobId of jobIds) {
    await prisma.$executeRaw`delete from job_events where job_id = ${jobId}::uuid`;
    await prisma.$executeRaw`delete from assignment_attempts where job_id = ${jobId}::uuid`;
    await prisma.$executeRaw`delete from jobs where id = ${jobId}::uuid`;
  }
  await prisma.$executeRawUnsafe(
    'alter table job_events enable trigger job_events_no_update_or_delete',
  );
  for (const businessId of ids.businesses) {
    await prisma.$executeRaw`delete from workers where business_id = ${businessId}::uuid`;
    await prisma.$executeRaw`delete from business_services where business_id = ${businessId}::uuid`;
    await prisma.$executeRaw`delete from credit_accounts where business_id = ${businessId}::uuid`;
    await prisma.$executeRaw`delete from provider_businesses where id = ${businessId}::uuid`;
  }
  await prisma.$executeRaw`delete from services where id = ${ids.service}::uuid`;
  await prisma.$executeRaw`delete from sms_outbox where to_e164 like '+97798%'`;
  for (const ownerId of ids.owners) {
    await prisma.$executeRaw`delete from users where id = ${ownerId}::uuid`;
  }
  await prisma.$executeRaw`delete from users where id = ${ids.customer}::uuid`;
  await prisma.$disconnect();
  await moduleRef.close();
});

beforeEach(() => {
  sent.length = 0;
});

describe('cascade start (§9.2)', () => {
  it('moves REQUESTED → ASSIGNING, queues 3 attempts, and offers position 0', async () => {
    const jobId = await createRequestedJob('2027-01-05T04:00:00.000Z');
    await handlers.start({ jobId });

    expect(await jobStatus(jobId)).toBe('ASSIGNING');
    expect(await statuses(jobId)).toEqual([
      { position: 0, status: 'QUEUED' },
      { position: 1, status: 'QUEUED' },
      { position: 2, status: 'QUEUED' },
    ]);
    expect(sent).toEqual([{ name: 'assignment.offer', data: { jobId, position: 0 } }]);
  });

  it('records the full scored candidate list so “why not me” has an answer', async () => {
    const jobId = await createRequestedJob('2027-01-06T04:00:00.000Z');
    await handlers.start({ jobId });

    const [event] = await prisma.$queryRaw<{ meta: { candidates: unknown[] } }[]>`
      select meta from job_events
       where job_id = ${jobId}::uuid and to_status = 'ASSIGNING'`;
    expect(event?.meta.candidates.length).toBe(ids.businesses.length);
  });

  it('drops a job that is no longer REQUESTED instead of cascading a cancelled booking', async () => {
    const jobId = await createRequestedJob('2027-01-07T04:00:00.000Z');
    await prisma.$executeRaw`
      update jobs set status = 'CANCELLED_BY_CUSTOMER' where id = ${jobId}::uuid`;

    await handlers.start({ jobId });

    expect(await statuses(jobId)).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe('offer and expiry (§9.2)', () => {
  it('offers, schedules its own expiry, and texts the provider', async () => {
    const jobId = await createRequestedJob('2027-01-08T04:00:00.000Z');
    await handlers.start({ jobId });
    sent.length = 0;

    await handlers.offer({ jobId, position: 0 });

    const rows = await statuses(jobId);
    expect(rows[0]).toEqual({ position: 0, status: 'OFFERED' });
    const expiry = sent.find((s) => s.name === 'assignment.expire');
    expect(expiry?.at).toBeInstanceOf(Date);
    expect(expiry!.at!.getTime()).toBeGreaterThan(Date.now());

    const [sms] = await prisma.$queryRaw<{ template_key: string }[]>`
      select template_key from sms_outbox order by id desc limit 1`;
    expect(sms?.template_key).toBe('OFFER_RECEIVED');
  });

  it('is a no-op when the same offer message is delivered twice', async () => {
    const jobId = await createRequestedJob('2027-01-09T04:00:00.000Z');
    await handlers.start({ jobId });
    await handlers.offer({ jobId, position: 0 });
    sent.length = 0;

    // pg-boss guarantees at-least-once, so the second delivery must change nothing.
    await handlers.offer({ jobId, position: 0 });
    expect(sent).toEqual([]);
  });

  it('walks to the next candidate when an offer expires', async () => {
    const jobId = await createRequestedJob('2027-01-10T04:00:00.000Z');
    await handlers.start({ jobId });
    await handlers.offer({ jobId, position: 0 });
    sent.length = 0;

    await handlers.expire({ jobId, position: 0 });

    const rows = await statuses(jobId);
    expect(rows[0]).toEqual({ position: 0, status: 'EXPIRED' });
    expect(sent).toEqual([{ name: 'assignment.offer', data: { jobId, position: 1 } }]);
  });

  it('fails the assignment once the last candidate lets it expire', async () => {
    const jobId = await createRequestedJob('2027-01-11T04:00:00.000Z');
    await handlers.start({ jobId });
    for (const position of [0, 1, 2]) {
      await handlers.offer({ jobId, position });
      await handlers.expire({ jobId, position });
    }

    expect(await jobStatus(jobId)).toBe('ASSIGNMENT_FAILED');
    const [sms] = await prisma.$queryRaw<{ template_key: string }[]>`
      select template_key from sms_outbox order by id desc limit 1`;
    expect(sms?.template_key).toBe('SLOT_UNAVAILABLE');
  });

  it('does not expire an offer that was already accepted', async () => {
    const jobId = await createRequestedJob('2027-01-12T04:00:00.000Z');
    await handlers.start({ jobId });
    await handlers.offer({ jobId, position: 0 });
    await prisma.$executeRaw`
      update assignment_attempts set status = 'ACCEPTED'
       where job_id = ${jobId}::uuid and position = 0`;
    sent.length = 0;

    await handlers.expire({ jobId, position: 0 });

    const rows = await statuses(jobId);
    expect(rows[0]?.status).toBe('ACCEPTED');
    expect(sent).toEqual([]);
  });
});
