import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { isCheckViolation, isExclusionViolation } from '../src/pg-errors';
import { PrismaService } from '../src/prisma.service';
import { TransactionHost } from '../src/transaction-host';

/**
 * These run against a real Postgres because that is the only place they mean
 * anything: the guarantees under test live in the database, not in the app (§23).
 * Start one with `docker compose -f docker-compose.local.yml up -d db`.
 */
const prisma = new PrismaClient();

const ids = {
  user: randomUUID(),
  business: randomUUID(),
  worker: randomUUID(),
  service: randomUUID(),
};

const START = '2026-09-01T04:00:00Z';
const END = '2026-09-01T06:00:00Z';
const OVERLAP_START = '2026-09-01T05:00:00Z';
const OVERLAP_END = '2026-09-01T07:00:00Z';

async function insertAssignedJob(start: string, end: string): Promise<string> {
  const id = randomUUID();
  await prisma.$executeRaw`
    insert into jobs (id, lane, status, customer_id, service_id, category, address_point,
                      landmark, ward, scheduled_start, scheduled_end, price_snapshot,
                      assigned_business_id, assigned_worker_id)
    values (${id}::uuid, 'EXPRESS', 'ASSIGNED', ${ids.user}::uuid, ${ids.service}::uuid,
            'CLEANING', st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography,
            'Near Bir Hospital', '22', ${start}::timestamptz, ${end}::timestamptz,
            '{"base":"150000","multiplier":"1.00","ruleLabel":null,"total":"150000"}'::jsonb,
            ${ids.business}::uuid, ${ids.worker}::uuid)`;
  return id;
}

beforeAll(async () => {
  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name)
    values (${ids.user}::uuid, ${'+9779' + Date.now().toString().slice(-9)}, 'CUSTOMER', 'Test User')`;
  await prisma.$executeRaw`
    insert into provider_businesses (id, legal_name, pan, owner_user_id, base_point, status)
    values (${ids.business}::uuid, 'Test Cleaners', ${'PAN' + Date.now()}, ${ids.user}::uuid,
            st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography, 'ACTIVE')`;
  await prisma.$executeRaw`
    insert into workers (id, business_id, first_name, last_initial, gender)
    values (${ids.worker}::uuid, ${ids.business}::uuid, 'Sita', 'K', 'F')`;
  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min)
    values (${ids.service}::uuid, 'CLEANING', 'Deep clean', 150000, 120)`;
  await prisma.$executeRaw`
    insert into credit_accounts (business_id, balance) values (${ids.business}::uuid, 100)`;
});

afterAll(async () => {
  // The append-only trigger blocks its own test data. Teardown is the one place
  // allowed to step around it — and needing to is itself proof the trigger works.
  await prisma.$executeRawUnsafe(
    'alter table credit_ledger disable trigger credit_ledger_no_update_or_delete',
  );
  await prisma.$executeRaw`delete from credit_ledger where business_id = ${ids.business}::uuid`;
  await prisma.$executeRawUnsafe(
    'alter table credit_ledger enable trigger credit_ledger_no_update_or_delete',
  );
  await prisma.$executeRaw`delete from jobs where assigned_business_id = ${ids.business}::uuid`;
  await prisma.$executeRaw`delete from credit_accounts where business_id = ${ids.business}::uuid`;
  await prisma.$executeRaw`delete from workers where id = ${ids.worker}::uuid`;
  await prisma.$executeRaw`delete from provider_businesses where id = ${ids.business}::uuid`;
  await prisma.$executeRaw`delete from services where id = ${ids.service}::uuid`;
  await prisma.$executeRaw`delete from users where id = ${ids.user}::uuid`;
  await prisma.$disconnect();
});

describe('no_worker_overlap exclusion constraint (§9.4)', () => {
  it('rejects a second live job overlapping the same worker', async () => {
    await insertAssignedJob(START, END);
    await expect(insertAssignedJob(OVERLAP_START, OVERLAP_END)).rejects.toThrow();
  });

  it('classifies the failure as 23P01 rather than swallowing it as unknown', async () => {
    // The sqlState extraction chain in pg-errors.ts falls back to a message regex,
    // and that fallback is load-bearing. A Prisma upgrade that reshapes the error
    // object must fail here, not silently turn a caught double-booking into a 500.
    let caught: unknown;
    try {
      await insertAssignedJob(OVERLAP_START, OVERLAP_END);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect(isExclusionViolation(caught)).toBe(true);
  });

  it('allows a back-to-back slot — the range is half-open', async () => {
    await expect(
      insertAssignedJob('2026-09-01T06:00:00Z', '2026-09-01T08:00:00Z'),
    ).resolves.toBeDefined();
  });
});

describe('append-only ledger (§8 invariant 1)', () => {
  it('accepts an insert', async () => {
    await prisma.$executeRaw`
      insert into credit_ledger (business_id, delta, balance_after, reason, idempotency_key)
      values (${ids.business}::uuid, -5, 95, 'JOB_CHARGE', ${'test:' + randomUUID()})`;
  });

  it('refuses an update, even from a superuser typo in psql', async () => {
    let caught: unknown;
    try {
      await prisma.$executeRaw`
        update credit_ledger set delta = 0 where business_id = ${ids.business}::uuid`;
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect(isCheckViolation(caught)).toBe(true);
  });

  it('refuses a delete', async () => {
    await expect(
      prisma.$executeRaw`delete from credit_ledger where business_id = ${ids.business}::uuid`,
    ).rejects.toThrow();
  });
});

describe('raw SQL inside TransactionHost (§7 trap 2)', () => {
  it('runs FOR UPDATE on the transaction connection, so it actually blocks', async () => {
    const root = new PrismaService();
    const host = new TransactionHost(root);
    const other = new PrismaClient();

    let competitorFinished = false;

    await host.run(async () => {
      await host.db.$queryRaw`
        select balance from credit_accounts where business_id = ${ids.business}::uuid for update`;

      // A second connection must not get the lock while we hold it.
      const competitor = other
        .$executeRaw`update credit_accounts set balance = balance + 1 where business_id = ${ids.business}::uuid`
        .then(() => {
          competitorFinished = true;
        });

      await new Promise((r) => setTimeout(r, 300));
      expect(competitorFinished).toBe(false);

      // Release by ending the transaction; then the competitor completes.
      void competitor;
    });

    await new Promise((r) => setTimeout(r, 300));
    expect(competitorFinished).toBe(true);

    await other.$disconnect();
    await root.$disconnect();
  }, 20_000);
});
