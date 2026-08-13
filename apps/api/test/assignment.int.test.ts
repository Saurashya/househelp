import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { QueueModule, QueueService } from '@househelp/adapters';
import { isExclusionViolation, PrismaModule, PrismaService } from '@househelp/db';
import { AssignmentModule } from '../src/assignment/assignment.module';
import { AssignmentService } from '../src/assignment/assignment.service';
import { RankingService } from '../src/assignment/ranking.service';
import { JobStateService } from '../src/jobs/job-state.service';

let moduleRef: TestingModule;
let assignment: AssignmentService;
let ranking: RankingService;
let jobState: JobStateService;
let databaseReady = false;
const prisma = new PrismaService();

const ids = {
  customer: randomUUID(),
  owner: randomUUID(),
  service: randomUUID(),
  acceptBusiness: randomUUID(),
  acceptWorker: randomUUID(),
  eligibleBusiness: randomUUID(),
  eligibleWorker: randomUUID(),
  outOfRadiusBusiness: randomUUID(),
  outOfRadiusWorker: randomUUID(),
  insufficientBusiness: randomUUID(),
  insufficientWorker: randomUUID(),
  blockedBusiness: randomUUID(),
  blockedWorker: randomUUID(),
  conflictingBusiness: randomUUID(),
  conflictingWorker: randomUUID(),
  maleOnlyBusiness: randomUUID(),
  maleOnlyWorker: randomUUID(),
  constraintBusiness: randomUUID(),
  constraintWorker: randomUUID(),
  concurrentJob: randomUUID(),
  expiredJob: randomUUID(),
  rankingJob: randomUUID(),
  rankingConflictJob: randomUUID(),
  constraintExistingJob: randomUUID(),
  constraintCandidateJob: randomUUID(),
};

const businessIds = [
  ids.acceptBusiness,
  ids.eligibleBusiness,
  ids.outOfRadiusBusiness,
  ids.insufficientBusiness,
  ids.blockedBusiness,
  ids.conflictingBusiness,
  ids.maleOnlyBusiness,
  ids.constraintBusiness,
];

const workerIds = [
  ids.acceptWorker,
  ids.eligibleWorker,
  ids.outOfRadiusWorker,
  ids.insufficientWorker,
  ids.blockedWorker,
  ids.conflictingWorker,
  ids.maleOnlyWorker,
  ids.constraintWorker,
];

const jobIds = [
  ids.concurrentJob,
  ids.expiredJob,
  ids.rankingJob,
  ids.rankingConflictJob,
  ids.constraintExistingJob,
  ids.constraintCandidateJob,
];

const priceSnapshot = JSON.stringify({
  base: '100000',
  multiplier: '1.00',
  ruleLabel: null,
  total: '100000',
});

async function insertBusiness(
  id: string,
  workerId: string,
  suffix: string,
  options: { lng?: number; radius?: number; balance?: number; gender?: 'F' | 'M' } = {},
): Promise<void> {
  const lng = options.lng ?? 85.324;
  const radius = options.radius ?? 8_000;
  const balance = options.balance ?? 100;
  const gender = options.gender ?? 'F';

  await prisma.$executeRaw`
    insert into provider_businesses
      (id, legal_name, pan, owner_user_id, base_point, service_radius_m, status)
    values
      (${id}::uuid, ${`Assignment ${suffix}`}, ${`ASSIGN-${suffix}-${Date.now()}`},
       ${ids.owner}::uuid,
       st_setsrid(st_makepoint(${lng}, 27.7172), 4326)::geography,
       ${radius}, 'ACTIVE')`;
  await prisma.$executeRaw`
    insert into workers (id, business_id, first_name, last_initial, gender, active)
    values (${workerId}::uuid, ${id}::uuid, ${suffix}, 'T', ${gender}, true)`;
  await prisma.$executeRaw`
    insert into business_services (business_id, service_id)
    values (${id}::uuid, ${ids.service}::uuid)`;
  await prisma.$executeRaw`
    insert into credit_accounts (business_id, billing_mode, balance, credit_limit)
    values (${id}::uuid, 'PREPAID', ${balance}, 0)`;
}

async function insertJob(
  id: string,
  status: string,
  start: Date,
  end: Date,
  options: {
    requiresFemale?: boolean;
    assignedBusinessId?: string;
    assignedWorkerId?: string;
  } = {},
): Promise<void> {
  await prisma.$executeRaw`
    insert into jobs
      (id, lane, status, customer_id, service_id, category, address_point,
       landmark, ward, requires_female_worker, scheduled_start, scheduled_end,
       price_snapshot, assigned_business_id, assigned_worker_id)
    values
      (${id}::uuid, 'EXPRESS', ${status}, ${ids.customer}::uuid, ${ids.service}::uuid,
       'CLEANING', st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography,
       'Assignment test landmark', '5', ${options.requiresFemale ?? false},
       ${start}, ${end}, ${priceSnapshot}::jsonb,
       ${options.assignedBusinessId ?? null}::uuid,
       ${options.assignedWorkerId ?? null}::uuid)`;
}

beforeAll(async () => {
  const queue = { send: vi.fn(async () => 'assignment-test-job') };
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      PrismaModule,
      QueueModule,
      AssignmentModule,
    ],
  })
    .overrideProvider(QueueService)
    .useValue(queue)
    .compile();
  await moduleRef.init();
  assignment = moduleRef.get(AssignmentService);
  ranking = moduleRef.get(RankingService);
  jobState = moduleRef.get(JobStateService);

  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${ids.customer}::uuid, ${`+97798${String(Date.now()).slice(-8)}`},
            'CUSTOMER', 'Assignment Customer', 'ACTIVE'),
           (${ids.owner}::uuid, ${`+97797${String(Date.now() + 1).slice(-8)}`},
            'PROVIDER_ADMIN', 'Assignment Owner', 'ACTIVE')`;
  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min, lane, active)
    values (${ids.service}::uuid, 'CLEANING', 'Assignment Test Cleaning',
            100000, 60, 'EXPRESS', true)`;

  await insertBusiness(ids.acceptBusiness, ids.acceptWorker, 'accept');
  await insertBusiness(ids.eligibleBusiness, ids.eligibleWorker, 'eligible');
  await insertBusiness(ids.outOfRadiusBusiness, ids.outOfRadiusWorker, 'radius', {
    lng: 85.4,
    radius: 100,
  });
  await insertBusiness(
    ids.insufficientBusiness,
    ids.insufficientWorker,
    'insufficient',
    { balance: 0 },
  );
  await insertBusiness(ids.blockedBusiness, ids.blockedWorker, 'blocked');
  await insertBusiness(ids.conflictingBusiness, ids.conflictingWorker, 'conflict');
  await insertBusiness(ids.maleOnlyBusiness, ids.maleOnlyWorker, 'male', { gender: 'M' });
  await insertBusiness(ids.constraintBusiness, ids.constraintWorker, 'constraint');

  const concurrentStart = new Date('2030-01-10T04:15:00.000Z');
  const concurrentEnd = new Date('2030-01-10T05:15:00.000Z');
  await insertJob(ids.concurrentJob, 'ASSIGNING', concurrentStart, concurrentEnd);
  await prisma.$executeRaw`
    insert into assignment_attempts
      (job_id, business_id, position, score, status, offered_at, expires_at)
    values
      (${ids.concurrentJob}::uuid, ${ids.acceptBusiness}::uuid, 0, 0.9000,
       'OFFERED', now(), now() + interval '10 minutes')`;

  await insertJob(
    ids.expiredJob,
    'ASSIGNING',
    new Date('2030-02-10T04:15:00.000Z'),
    new Date('2030-02-10T05:15:00.000Z'),
  );
  await prisma.$executeRaw`
    insert into assignment_attempts
      (job_id, business_id, position, score, status, offered_at, expires_at)
    values
      (${ids.expiredJob}::uuid, ${ids.acceptBusiness}::uuid, 0, 0.9000,
       'OFFERED', now() - interval '11 minutes', now() - interval '1 minute')`;

  const rankingStart = new Date('2031-01-10T04:15:00.000Z');
  const rankingEnd = new Date('2031-01-10T05:15:00.000Z');
  await insertJob(ids.rankingJob, 'REQUESTED', rankingStart, rankingEnd, {
    requiresFemale: true,
  });
  await insertJob(ids.rankingConflictJob, 'ASSIGNED', rankingStart, rankingEnd, {
    assignedBusinessId: ids.conflictingBusiness,
    assignedWorkerId: ids.conflictingWorker,
  });
  await prisma.$executeRaw`
    insert into blocklist (customer_id, business_id, reason)
    values (${ids.customer}::uuid, ${ids.blockedBusiness}::uuid, 'test block')`;

  const constraintStart = new Date('2032-01-10T04:15:00.000Z');
  const constraintEnd = new Date('2032-01-10T05:15:00.000Z');
  await insertJob(ids.constraintExistingJob, 'ASSIGNED', constraintStart, constraintEnd, {
    assignedBusinessId: ids.constraintBusiness,
    assignedWorkerId: ids.constraintWorker,
  });
  await insertJob(ids.constraintCandidateJob, 'ASSIGNING', constraintStart, constraintEnd, {
    assignedBusinessId: ids.constraintBusiness,
    assignedWorkerId: ids.constraintWorker,
  });

  databaseReady = true;
});

afterAll(async () => {
  if (databaseReady) {
    // The append-only triggers block their own fixtures. Teardown is the sole bypass.
    await prisma.$executeRawUnsafe(
      'alter table credit_ledger disable trigger credit_ledger_no_update_or_delete',
    );
    await prisma.$executeRawUnsafe(
      'alter table job_events disable trigger job_events_no_update_or_delete',
    );
    for (const jobId of jobIds) {
      await prisma.$executeRaw`delete from credit_ledger where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from job_events where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from assignment_attempts where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from jobs where id = ${jobId}::uuid`;
    }
    await prisma.$executeRawUnsafe(
      'alter table job_events enable trigger job_events_no_update_or_delete',
    );
    await prisma.$executeRawUnsafe(
      'alter table credit_ledger enable trigger credit_ledger_no_update_or_delete',
    );
    await prisma.$executeRaw`
      delete from blocklist where customer_id = ${ids.customer}::uuid`;
    for (let index = 0; index < businessIds.length; index += 1) {
      const businessId = businessIds[index]!;
      await prisma.$executeRaw`
        delete from credit_accounts where business_id = ${businessId}::uuid`;
      await prisma.$executeRaw`
        delete from business_services where business_id = ${businessId}::uuid`;
      await prisma.$executeRaw`delete from workers where id = ${workerIds[index]}::uuid`;
      await prisma.$executeRaw`
        delete from provider_businesses where id = ${businessId}::uuid`;
    }
    await prisma.$executeRaw`delete from services where id = ${ids.service}::uuid`;
    await prisma.$executeRaw`
      delete from users where id in (${ids.customer}::uuid, ${ids.owner}::uuid)`;
  }
  await prisma.$disconnect();
  await moduleRef?.close();
});

describe('AssignmentService.accept (§9.3)', () => {
  it('serialises 20 simultaneous accepts into one assignment and one charge', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        assignment.accept(ids.concurrentJob, ids.acceptBusiness, ids.owner),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(19);

    const [job] = await prisma.$queryRaw<
      { status: string; assigned_worker_id: string; credit_cost: number }[]
    >`
      select status, assigned_worker_id, credit_cost
        from jobs where id = ${ids.concurrentJob}::uuid`;
    expect(job).toEqual({
      status: 'ASSIGNED',
      assigned_worker_id: ids.acceptWorker,
      credit_cost: 5,
    });

    const [charge] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count
        from credit_ledger
       where job_id = ${ids.concurrentJob}::uuid and reason = 'JOB_CHARGE'`;
    expect(charge?.count).toBe(1);

    const [overlaps] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count
        from jobs a
        join jobs b on a.id < b.id
                   and a.assigned_worker_id = b.assigned_worker_id
                   and tstzrange(a.scheduled_start, a.scheduled_end, '[)')
                       && tstzrange(b.scheduled_start, b.scheduled_end, '[)')
       where a.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')
         and b.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')`;
    expect(overlaps?.count).toBe(0);
  }, 60_000);

  it('rejects an expired offer using database time even when the app clock is behind', async () => {
    const appClock = vi.spyOn(Date, 'now').mockReturnValue(0);
    await expect(
      assignment.accept(ids.expiredJob, ids.acceptBusiness, ids.owner),
    ).rejects.toMatchObject({ response: { code: 'OFFER_EXPIRED' } });
    appClock.mockRestore();

    const [attempt] = await prisma.$queryRaw<{ status: string }[]>`
      select status from assignment_attempts
       where job_id = ${ids.expiredJob}::uuid`;
    expect(attempt?.status).toBe('OFFERED');
  });
});

describe('PostgreSQL exclusion classification (§9.4)', () => {
  it('classifies a real no_worker_overlap 23P01 through the Prisma error shape', async () => {
    let exclusionError: unknown;
    try {
      await prisma.$executeRaw`
        update jobs set status = 'ASSIGNED'
         where id = ${ids.constraintCandidateJob}::uuid`;
    } catch (error) {
      exclusionError = error;
    }

    expect(exclusionError).toBeDefined();
    expect(isExclusionViolation(exclusionError)).toBe(true);
  });
});

describe('RankingService.rank (§9.1)', () => {
  it('excludes every ineligible candidate required by the ranking specification', async () => {
    const candidates = await ranking.rank(await jobState.find(ids.rankingJob));
    const rankedIds = candidates.map((candidate) => candidate.id);

    expect(rankedIds).toContain(ids.eligibleBusiness);
    expect(rankedIds).not.toContain(ids.outOfRadiusBusiness);
    expect(rankedIds).not.toContain(ids.insufficientBusiness);
    expect(rankedIds).not.toContain(ids.blockedBusiness);
    expect(rankedIds).not.toContain(ids.conflictingBusiness);
    expect(rankedIds).not.toContain(ids.maleOnlyBusiness);
  });
});
