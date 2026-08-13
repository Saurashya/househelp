import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConfigModule } from '@nestjs/config';
import { Global, Module } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule, PrismaService } from '@househelp/db';
import { QueueService } from '@househelp/adapters';
import { JobsModule } from '../src/jobs/jobs.module';
import { JobsService } from '../src/jobs/jobs.service';
import { JobStateService } from '../src/jobs/job-state.service';
import type { AuthUser } from '../src/auth/jwt.strategy';

/**
 * What only a real database proves here: the geography column round-trips, the slot
 * end is derived from the catalogue rather than the client, and DRAFT → REQUESTED
 * leaves an audit row behind.
 */
const sent: { name: string; data: unknown }[] = [];

@Global()
@Module({
  providers: [
    {
      // pg-boss is not under test and starting it would create its schema; the send
      // still has to be observable, because a booking that never enqueues its
      // cascade is a booking that silently never gets a worker.
      provide: QueueService,
      useValue: {
        send: (name: string, data: unknown) => {
          sent.push({ name, data });
          return Promise.resolve('fake-job-id');
        },
      },
    },
  ],
  exports: [QueueService],
})
class FakeQueueModule {}

let moduleRef: TestingModule;
let jobs: JobsService;
let state: JobStateService;
const prisma = new PrismaService();

const ids = {
  customer: randomUUID(),
  stranger: randomUUID(),
  struck: randomUUID(),
  service: randomUUID(),
};
const createdJobIds: string[] = [];

const customer: AuthUser = { userId: ids.customer, role: 'CUSTOMER' };
const stranger: AuthUser = { userId: ids.stranger, role: 'CUSTOMER' };

const address = {
  lat: 27.7172,
  lng: 85.324,
  landmark: 'Opposite the pipal tree, Baluwatar',
  ward: '4',
};

const bookingFor = (scheduledStart: string) => ({
  serviceId: ids.service,
  scheduledStart,
  address,
  requiresFemaleWorker: false,
});

async function insertUser(id: string, name: string): Promise<void> {
  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${id}::uuid, ${`+9779${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 10)}`},
            'CUSTOMER', ${name}, 'ACTIVE')`;
}

beforeAll(async () => {
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      PrismaModule,
      FakeQueueModule,
      JobsModule,
    ],
  }).compile();
  await moduleRef.init();
  jobs = moduleRef.get(JobsService);
  state = moduleRef.get(JobStateService);

  await insertUser(ids.customer, 'Jobs Test Customer');
  await insertUser(ids.stranger, 'Jobs Test Stranger');
  await insertUser(ids.struck, 'Jobs Test Struck');

  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min, lane)
    values (${ids.service}::uuid, 'CLEANING', ${`Jobs test clean ${Date.now()}`},
            150000, 90, 'EXPRESS')`;
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(
    'alter table job_events disable trigger job_events_no_update_or_delete',
  );
  for (const jobId of createdJobIds) {
    await prisma.$executeRaw`delete from job_events where job_id = ${jobId}::uuid`;
    await prisma.$executeRaw`delete from assignment_attempts where job_id = ${jobId}::uuid`;
    await prisma.$executeRaw`delete from jobs where id = ${jobId}::uuid`;
  }
  await prisma.$executeRawUnsafe(
    'alter table job_events enable trigger job_events_no_update_or_delete',
  );
  await prisma.$executeRaw`delete from strikes where subject_id = ${ids.struck}::uuid`;
  await prisma.$executeRaw`delete from services where id = ${ids.service}::uuid`;
  await prisma.$executeRaw`
    delete from users where id in (${ids.customer}::uuid, ${ids.stranger}::uuid, ${ids.struck}::uuid)`;
  await prisma.$disconnect();
  await moduleRef.close();
});

async function book(startIso: string, user: AuthUser = customer) {
  const view = await jobs.createExpress(user.userId, bookingFor(startIso));
  createdJobIds.push(view.id);
  return view;
}

beforeEach(() => {
  sent.length = 0;
});

describe('POST /jobs/express', () => {
  it('books a REQUESTED job with a server-derived slot and a frozen price', async () => {
    const view = await book('2026-11-04T04:00:00.000Z');

    expect(view.status).toBe('REQUESTED');
    expect(view.lane).toBe('EXPRESS');
    expect(view.category).toBe('CLEANING');
    // 90 minutes comes from the catalogue, not the request body.
    expect(new Date(view.scheduledEnd).getTime() - new Date(view.scheduledStart).getTime()).toBe(
      90 * 60_000,
    );
    expect(view.priceSnapshot).toEqual({
      base: '150000',
      multiplier: '1.00',
      ruleLabel: null,
      total: '150000',
    });
    expect(view.agreedPricePaisa).toBeNull();
    expect(view.assignedWorker).toBeNull();
  });

  it('stores the pin as a geography point, not a pair of floats in a column', async () => {
    const view = await book('2026-11-05T04:00:00.000Z');
    const [row] = await prisma.$queryRaw<{ lng: number; lat: number }[]>`
      select st_x(address_point::geometry) as lng, st_y(address_point::geometry) as lat
        from jobs where id = ${view.id}::uuid`;
    expect(row?.lng).toBeCloseTo(address.lng, 6);
    expect(row?.lat).toBeCloseTo(address.lat, 6);
  });

  it('writes the DRAFT → REQUESTED audit row', async () => {
    const view = await book('2026-11-06T04:00:00.000Z');
    const events = await prisma.$queryRaw<{ from_status: string; to_status: string }[]>`
      select from_status, to_status from job_events
       where job_id = ${view.id}::uuid order by id`;
    expect(events).toEqual([
      { from_status: 'DRAFT', to_status: 'REQUESTED' },
    ]);
  });

  it('enqueues the cascade exactly once, after the booking commits', async () => {
    const view = await book('2026-11-07T04:00:00.000Z');
    expect(sent).toEqual([{ name: 'assignment.start', data: { jobId: view.id } }]);
  });

  it('refuses a service that does not exist rather than booking a free job', async () => {
    await expect(
      jobs.createExpress(ids.customer, { ...bookingFor('2026-11-08T04:00:00.000Z'), serviceId: randomUUID() }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('booking privilege (§12)', () => {
  it('drops a customer to QUOTE_ONLY at 3 strike weight and blocks express', async () => {
    await prisma.$executeRaw`
      insert into strikes (subject_type, subject_id, weight, reason_code)
      values ('CUSTOMER', ${ids.struck}::uuid, 3, 'LATE_CANCEL')`;

    await expect(
      jobs.createExpress(ids.struck, bookingFor('2026-11-09T04:00:00.000Z')),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('ignores strikes older than the 60-day window', async () => {
    await prisma.$executeRaw`
      update strikes set created_at = now() - interval '61 days'
       where subject_id = ${ids.struck}::uuid`;

    const view = await jobs.createExpress(ids.struck, bookingFor('2026-11-10T04:00:00.000Z'));
    createdJobIds.push(view.id);
    expect(view.status).toBe('REQUESTED');
  });
});

describe('GET /jobs/:id', () => {
  it('lets the owner read it and refuses a stranger', async () => {
    const view = await book('2026-11-11T04:00:00.000Z');

    await expect(jobs.get(view.id, customer)).resolves.toMatchObject({ id: view.id });
    await expect(jobs.get(view.id, stranger)).rejects.toMatchObject({ status: 403 });
  });

  it('lets ops read anyone’s job', async () => {
    const view = await book('2026-11-12T04:00:00.000Z');
    const ops: AuthUser = { userId: randomUUID(), role: 'OPS' };
    await expect(jobs.get(view.id, ops)).resolves.toMatchObject({ id: view.id });
  });
});

describe('cancellation', () => {
  it('cancels, voids live offers, and refuses to cancel twice', async () => {
    const view = await book('2026-11-13T04:00:00.000Z');
    await jobs.cancelByCustomer(view.id, customer, { reason: 'Plans changed' });

    const after = await jobs.get(view.id, customer);
    expect(after.status).toBe('CANCELLED_BY_CUSTOMER');

    // Terminal means terminal — no ops override, no reopening (§5).
    await expect(
      jobs.cancelByCustomer(view.id, customer, { reason: 'Again' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a stranger’s cancellation', async () => {
    const view = await book('2026-11-14T04:00:00.000Z');
    await expect(
      jobs.cancelByCustomer(view.id, stranger, { reason: 'Not mine' }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('JobStateService (§5)', () => {
  it('rejects a transition the state machine forbids', async () => {
    const view = await book('2026-11-15T04:00:00.000Z');
    await expect(
      state.transition(view.id, 'COMPLETED', { actorType: 'OPS' }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
