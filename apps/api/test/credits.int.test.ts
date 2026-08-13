import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { isCheckViolation, PrismaModule, PrismaService } from '@househelp/db';
import { idempotency } from '@househelp/core';
import { CreditsModule } from '../src/credits/credits.module';
import { CreditsService } from '../src/credits/credits.service';

let moduleRef: TestingModule;
let credits: CreditsService;
let databaseReady = false;
const prisma = new PrismaService();

const ids = {
  owner: randomUUID(),
  replayBusiness: randomUUID(),
  fuzzBusiness: randomUUID(),
  prepaidBusiness: randomUUID(),
  postpaidBusiness: randomUUID(),
};

const businessIds = [
  ids.replayBusiness,
  ids.fuzzBusiness,
  ids.prepaidBusiness,
  ids.postpaidBusiness,
];

async function insertBusiness(id: string, suffix: string): Promise<void> {
  await prisma.$executeRaw`
    insert into provider_businesses
      (id, legal_name, pan, owner_user_id, base_point, status)
    values
      (${id}::uuid, ${`Credits Test ${suffix}`}, ${`CREDITS-${suffix}-${Date.now()}`},
       ${ids.owner}::uuid,
       st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography, 'ACTIVE')`;
}

beforeAll(async () => {
  moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, CreditsModule],
  }).compile();
  await moduleRef.init();
  databaseReady = true;
  credits = moduleRef.get(CreditsService);

  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${ids.owner}::uuid, ${`+9779${String(Date.now()).slice(-9)}`},
            'PROVIDER_ADMIN', 'Credits Test Owner', 'ACTIVE')`;
  await insertBusiness(ids.replayBusiness, 'replay');
  await insertBusiness(ids.fuzzBusiness, 'fuzz');
  await insertBusiness(ids.prepaidBusiness, 'prepaid');
  await insertBusiness(ids.postpaidBusiness, 'postpaid');

  await prisma.$executeRaw`
    insert into credit_accounts (business_id, billing_mode, balance, credit_limit)
    values (${ids.replayBusiness}::uuid, 'PREPAID', 0, 0),
           (${ids.fuzzBusiness}::uuid, 'PREPAID', 0, 0),
           (${ids.prepaidBusiness}::uuid, 'PREPAID', 0, 100),
           (${ids.postpaidBusiness}::uuid, 'POSTPAID', 0, 20)`;
});

afterAll(async () => {
  if (databaseReady) {
    // The append-only trigger blocks its own fixtures. Teardown is the sole bypass.
    await prisma.$executeRawUnsafe(
      'alter table credit_ledger disable trigger credit_ledger_no_update_or_delete',
    );
    for (const businessId of businessIds) {
      await prisma.$executeRaw`
        delete from credit_ledger where business_id = ${businessId}::uuid`;
    }
    await prisma.$executeRawUnsafe(
      'alter table credit_ledger enable trigger credit_ledger_no_update_or_delete',
    );
    for (const businessId of businessIds) {
      await prisma.$executeRaw`
        delete from credit_accounts where business_id = ${businessId}::uuid`;
      await prisma.$executeRaw`
        delete from provider_businesses where id = ${businessId}::uuid`;
    }
    await prisma.$executeRaw`delete from users where id = ${ids.owner}::uuid`;
  }
  await prisma.$disconnect();
  await moduleRef?.close();
});

describe('CreditsService.apply idempotency (§8)', () => {
  it('applies the same key 100 times but writes exactly one ledger row', async () => {
    const key = idempotency.adminAdjust(randomUUID());
    const results = [];

    for (let i = 0; i < 100; i += 1) {
      results.push(
        await credits.apply({
          businessId: ids.replayBusiness,
          delta: 37,
          reason: 'ADMIN_ADJUST',
          idempotencyKey: key,
          note: 'idempotency replay test',
        }),
      );
    }

    expect(results.filter((result) => result.applied)).toHaveLength(1);
    expect(results.every((result) => result.balanceAfter === 37)).toBe(true);

    const [row] = await prisma.$queryRaw<{ ledger_count: number; balance: number }[]>`
      select count(cl.id)::int as ledger_count, ca.balance
        from credit_accounts ca
        left join credit_ledger cl on cl.business_id = ca.business_id
       where ca.business_id = ${ids.replayBusiness}::uuid
       group by ca.balance`;
    expect(row).toEqual({ ledger_count: 1, balance: 37 });
  });

  it('resolves 20 concurrent duplicates without surfacing an error', async () => {
    const key = idempotency.adminAdjust(randomUUID());
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        credits.apply({
          businessId: ids.replayBusiness,
          delta: 11,
          reason: 'ADMIN_ADJUST',
          idempotencyKey: key,
          note: 'concurrent duplicate test',
        }),
      ),
    );

    expect(results.filter((result) => result.applied)).toHaveLength(1);
    expect(results.every((result) => result.balanceAfter === 48)).toBe(true);

    const [row] = await prisma.$queryRaw<{ ledger_count: number; balance: number }[]>`
      select count(cl.id)::int as ledger_count, ca.balance
        from credit_accounts ca
        join credit_ledger cl on cl.business_id = ca.business_id
       where ca.business_id = ${ids.replayBusiness}::uuid
         and cl.idempotency_key = ${key}
       group by ca.balance`;
    expect(row).toEqual({ ledger_count: 1, balance: 48 });
  });
});

describe('ledger reconciliation (§8 invariant 4)', () => {
  it('keeps the balance cache equal to the ledger through 2,500 random mutations', async () => {
    let expected = 0;

    for (let i = 0; i < 2_500; i += 1) {
      const magnitude = randomInt(1, 9);
      const delta = expected < magnitude || randomInt(0, 2) === 0 ? magnitude : -magnitude;
      expected += delta;
      await credits.apply({
        businessId: ids.fuzzBusiness,
        delta,
        reason: 'ADMIN_ADJUST',
        idempotencyKey: idempotency.adminAdjust(randomUUID()),
        note: 'reconciliation fuzz',
      });
    }

    const [row] = await prisma.$queryRaw<
      { balance: number; ledger_balance: bigint; ledger_count: number }[]
    >`
      select ca.balance, sum(cl.delta)::bigint as ledger_balance,
             count(cl.id)::int as ledger_count
        from credit_accounts ca
        join credit_ledger cl on cl.business_id = ca.business_id
       where ca.business_id = ${ids.fuzzBusiness}::uuid
       group by ca.balance`;

    expect(row.balance).toBe(expected);
    expect(row.ledger_balance).toBe(BigInt(expected));
    expect(row.ledger_count).toBe(2_500);
    expect((await credits.reconcile()).map((drift) => drift.businessId)).not.toContain(
      ids.fuzzBusiness,
    );
  }, 60_000);
});

describe('credit floors (§8 invariant 3)', () => {
  it('never lets prepaid cross below zero, regardless of credit_limit', async () => {
    await credits.apply({
      businessId: ids.prepaidBusiness,
      delta: 5,
      reason: 'ADMIN_ADJUST',
      idempotencyKey: idempotency.adminAdjust(randomUUID()),
      note: 'prepaid seed',
    });
    await expect(
      credits.apply({
        businessId: ids.prepaidBusiness,
        delta: -5,
        reason: 'JOB_CHARGE',
        idempotencyKey: idempotency.jobCharge(randomUUID()),
      }),
    ).resolves.toEqual({ applied: true, balanceAfter: 0 });
    await expect(
      credits.apply({
        businessId: ids.prepaidBusiness,
        delta: -1,
        reason: 'JOB_CHARGE',
        idempotencyKey: idempotency.jobCharge(randomUUID()),
      }),
    ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_CREDITS' } });
  });

  it('lets postpaid reach exactly -credit_limit and not one credit further', async () => {
    await expect(
      credits.apply({
        businessId: ids.postpaidBusiness,
        delta: -20,
        reason: 'JOB_CHARGE',
        idempotencyKey: idempotency.jobCharge(randomUUID()),
      }),
    ).resolves.toEqual({ applied: true, balanceAfter: -20 });
    await expect(
      credits.apply({
        businessId: ids.postpaidBusiness,
        delta: -1,
        reason: 'JOB_CHARGE',
        idempotencyKey: idempotency.jobCharge(randomUUID()),
      }),
    ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_CREDITS' } });
  });
});

describe('append-only ledger (§8 invariant 1)', () => {
  it('rejects both UPDATE and DELETE at the database trigger', async () => {
    let updateError: unknown;
    try {
      await prisma.$executeRaw`
        update credit_ledger set delta = 0
         where business_id = ${ids.replayBusiness}::uuid`;
    } catch (error) {
      updateError = error;
    }
    expect(updateError).toBeDefined();
    expect(isCheckViolation(updateError)).toBe(true);

    let deleteError: unknown;
    try {
      await prisma.$executeRaw`
        delete from credit_ledger where business_id = ${ids.replayBusiness}::uuid`;
    } catch (error) {
      deleteError = error;
    }
    expect(deleteError).toBeDefined();
    expect(isCheckViolation(deleteError)).toBe(true);
  });
});
