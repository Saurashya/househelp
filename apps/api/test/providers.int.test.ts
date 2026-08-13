import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '@nestjs/config';
import { Global, Module } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { QueueService } from '@househelp/adapters';
import { PrismaModule, PrismaService } from '@househelp/db';
import type { AuthUser } from '../src/auth/jwt.strategy';
import { ProvidersModule } from '../src/providers/providers.module';
import { ProvidersService } from '../src/providers/providers.service';

@Global()
@Module({
  providers: [
    {
      provide: QueueService,
      useValue: { send: () => Promise.resolve('providers-test-job') },
    },
  ],
  exports: [QueueService],
})
class FakeQueueModule {}

let moduleRef: TestingModule;
let providers: ProvidersService;
let databaseReady = false;
const prisma = new PrismaService();

const ids = {
  owner: randomUUID(),
  customer: randomUUID(),
  service: randomUUID(),
  business: randomUUID(),
  assignedWorker: randomUUID(),
  busyWorker: randomUUID(),
  checkInJob: randomUUID(),
  completionJob: randomUUID(),
  busyJob: randomUUID(),
  reassignJob: randomUUID(),
  beforePhoto: randomUUID(),
  afterPhoto: randomUUID(),
};
const jobIds = [ids.checkInJob, ids.completionJob, ids.busyJob, ids.reassignJob];

const providerUser: AuthUser = {
  userId: ids.owner,
  role: 'PROVIDER_ADMIN',
  businessId: ids.business,
};

const priceSnapshot = JSON.stringify({
  base: '100000',
  multiplier: '1.00',
  ruleLabel: null,
  total: '100000',
});

async function insertJob(
  id: string,
  status: 'ASSIGNED' | 'IN_PROGRESS',
  workerId: string,
  start: Date,
  end: Date,
): Promise<void> {
  await prisma.$executeRaw`
    insert into jobs
      (id, lane, status, customer_id, service_id, category, address_point,
       landmark, ward, scheduled_start, scheduled_end, price_snapshot,
       assigned_business_id, assigned_worker_id)
    values
      (${id}::uuid, 'EXPRESS', ${status}, ${ids.customer}::uuid, ${ids.service}::uuid,
       'CLEANING', st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography,
       'Providers test landmark', '5', ${start}, ${end}, ${priceSnapshot}::jsonb,
       ${ids.business}::uuid, ${workerId}::uuid)`;
}

beforeAll(async () => {
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      PrismaModule,
      FakeQueueModule,
      ProvidersModule,
    ],
  }).compile();
  await moduleRef.init();
  providers = moduleRef.get(ProvidersService);

  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${ids.owner}::uuid, ${`+97798${String(Date.now()).slice(-8)}`},
            'PROVIDER_ADMIN', 'Providers Test Owner', 'ACTIVE'),
           (${ids.customer}::uuid, ${`+97797${String(Date.now() + 1).slice(-8)}`},
            'CUSTOMER', 'Providers Test Customer', 'ACTIVE')`;
  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min, lane, active)
    values (${ids.service}::uuid, 'CLEANING', ${`Providers clean ${Date.now()}`},
            100000, 60, 'EXPRESS', true)`;
  await prisma.$executeRaw`
    insert into provider_businesses
      (id, legal_name, pan, owner_user_id, base_point, service_radius_m, status)
    values
      (${ids.business}::uuid, 'Providers Test Services', ${String(Date.now()).slice(-9)},
       ${ids.owner}::uuid,
       st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography,
       8000, 'ACTIVE')`;
  await prisma.$executeRaw`
    insert into business_services (business_id, service_id)
    values (${ids.business}::uuid, ${ids.service}::uuid)`;
  await prisma.$executeRaw`
    insert into workers (id, business_id, first_name, last_initial, gender, active)
    values (${ids.assignedWorker}::uuid, ${ids.business}::uuid, 'Asha', 'K', 'F', true),
           (${ids.busyWorker}::uuid, ${ids.business}::uuid, 'Bina', 'R', 'F', true)`;

  await insertJob(
    ids.checkInJob,
    'ASSIGNED',
    ids.assignedWorker,
    new Date('2035-01-10T04:00:00.000Z'),
    new Date('2035-01-10T05:00:00.000Z'),
  );
  await insertJob(
    ids.completionJob,
    'IN_PROGRESS',
    ids.assignedWorker,
    new Date('2035-01-11T04:00:00.000Z'),
    new Date('2035-01-11T05:00:00.000Z'),
  );
  await insertJob(
    ids.busyJob,
    'ASSIGNED',
    ids.busyWorker,
    new Date('2035-01-12T04:00:00.000Z'),
    new Date('2035-01-12T05:00:00.000Z'),
  );
  await insertJob(
    ids.reassignJob,
    'ASSIGNED',
    ids.assignedWorker,
    new Date('2035-01-12T04:15:00.000Z'),
    new Date('2035-01-12T04:45:00.000Z'),
  );
  databaseReady = true;
});

afterAll(async () => {
  if (databaseReady) {
    // Append-only is bypassed only so this integration fixture can clean itself up.
    await prisma.$executeRawUnsafe(
      'alter table job_events disable trigger job_events_no_update_or_delete',
    );
    for (const jobId of jobIds) {
      await prisma.$executeRaw`delete from job_check_ins where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from stored_files where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from job_events where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from jobs where id = ${jobId}::uuid`;
    }
    await prisma.$executeRawUnsafe(
      'alter table job_events enable trigger job_events_no_update_or_delete',
    );
    await prisma.$executeRaw`delete from workers where business_id = ${ids.business}::uuid`;
    await prisma.$executeRaw`
      delete from business_services where business_id = ${ids.business}::uuid`;
    await prisma.$executeRaw`
      delete from provider_businesses where id = ${ids.business}::uuid`;
    await prisma.$executeRaw`delete from services where id = ${ids.service}::uuid`;
    await prisma.$executeRaw`
      delete from users where id in (${ids.owner}::uuid, ${ids.customer}::uuid)`;
  }
  await prisma.$disconnect();
  await moduleRef?.close();
});

describe('offline-safe provider check-in (§18)', () => {
  it('stores both clocks and returns the original row when clientId is replayed', async () => {
    const dto = {
      clientId: randomUUID(),
      occurredAt: '2020-01-01T00:00:00.000Z',
      point: { lat: 27.7172, lng: 85.324 },
    };

    const first = await providers.checkIn(providerUser, ids.checkInJob, dto);
    const replay = await providers.checkIn(providerUser, ids.checkInJob, dto);
    expect(replay).toEqual(first);

    const [stored] = await prisma.$queryRaw<{
      count: number;
      occurred_at: Date;
      server_received_at: Date;
    }[]>`
      select count(*)::int as count, min(occurred_at) as occurred_at,
             min(server_received_at) as server_received_at
        from job_check_ins where client_id = ${dto.clientId}::uuid`;
    expect(stored?.count).toBe(1);
    expect(stored?.occurred_at.toISOString()).toBe(dto.occurredAt);
    expect(stored?.server_received_at.getUTCFullYear()).toBeGreaterThan(2020);
    expect(stored?.server_received_at.toISOString()).not.toBe(dto.occurredAt);

    const [job] = await prisma.$queryRaw<{ status: string }[]>`
      select status from jobs where id = ${ids.checkInJob}::uuid`;
    expect(job?.status).toBe('IN_PROGRESS');
  });
});

describe('photo-gated completion (§14.3)', () => {
  it('rejects missing photos, then completes and appends the audit event with valid job photos', async () => {
    await expect(
      providers.complete(providerUser, ids.completionJob, {
        clientId: randomUUID(),
        beforePhotoIds: [],
        afterPhotoIds: [],
      }),
    ).rejects.toMatchObject({
      status: 412,
      response: { code: 'JOB_PHOTOS_REQUIRED' },
    });

    await prisma.$executeRaw`
      insert into stored_files
        (id, kind, rel_path, mime, bytes, sha256, owner_user_id, job_id)
      values
        (${ids.beforePhoto}::uuid, 'JOB_BEFORE', 'test/before', 'image/webp', 10,
         'before-sha', ${ids.owner}::uuid, ${ids.completionJob}::uuid),
        (${ids.afterPhoto}::uuid, 'JOB_AFTER', 'test/after', 'image/webp', 10,
         'after-sha', ${ids.owner}::uuid, ${ids.completionJob}::uuid)`;

    await providers.complete(providerUser, ids.completionJob, {
      clientId: randomUUID(),
      beforePhotoIds: [ids.beforePhoto],
      afterPhotoIds: [ids.afterPhoto],
    });

    const [job] = await prisma.$queryRaw<{ status: string }[]>`
      select status from jobs where id = ${ids.completionJob}::uuid`;
    expect(job?.status).toBe('COMPLETED');
    const events = await prisma.$queryRaw<{ from_status: string; to_status: string }[]>`
      select from_status, to_status from job_events
       where job_id = ${ids.completionJob}::uuid order by id`;
    expect(events).toContainEqual({ from_status: 'IN_PROGRESS', to_status: 'COMPLETED' });
  });
});

describe('worker assignment', () => {
  it('maps the real no_worker_overlap exclusion violation to a 409', async () => {
    await expect(
      providers.assignWorker(providerUser, ids.reassignJob, { workerId: ids.busyWorker }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKER_SCHEDULE_CONFLICT' },
    });
  });
});

describe('worker roster privacy (PRD §10.4)', () => {
  it('serialises only lastInitial and idOnFile, never an ID number or surname', async () => {
    const view = await providers.createWorker(providerUser, {
      firstName: 'Chandra',
      lastInitial: 'S',
      gender: 'OTHER',
      idNumber: 'SECRET-CITIZENSHIP-1234',
      active: true,
    });
    const serialised = JSON.stringify(view);
    expect(view.idOnFile).toBe(true);
    expect(serialised).not.toContain('SECRET-CITIZENSHIP-1234');
    expect(serialised).not.toContain('idNumber');
    expect(serialised).not.toContain('surname');
    expect(serialised).not.toContain('lastName');
    expect(Object.keys(JSON.parse(serialised) as Record<string, unknown>).sort()).toEqual(
      ['active', 'firstName', 'gender', 'id', 'idOnFile', 'lastInitial', 'photoUrl'].sort(),
    );

    const [stored] = await prisma.$queryRaw<{ id_number_enc: Uint8Array }[]>`
      select id_number_enc from workers where id = ${view.id}::uuid`;
    expect(stored?.id_number_enc).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(stored?.id_number_enc ?? []).toString('utf8')).not.toContain(
      'SECRET-CITIZENSHIP-1234',
    );
  });
});
