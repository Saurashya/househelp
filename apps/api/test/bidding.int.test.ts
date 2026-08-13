import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigModule } from '@nestjs/config';
import { Global, Module } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { QueueService, QUEUE } from '@househelp/adapters';
import { PrismaModule, PrismaService } from '@househelp/db';
import { BiddingModule } from '../src/bidding/bidding.module';
import { BiddingService } from '../src/bidding/bidding.service';

const sent: { name: string; data: object; at?: Date }[] = [];

@Global()
@Module({
  providers: [
    {
      provide: QueueService,
      useValue: {
        send: (name: string, data: object) => {
          sent.push({ name, data });
          return Promise.resolve('bidding-test-job');
        },
        sendAt: (name: string, data: object, at: Date) => {
          sent.push({ name, data, at });
          return Promise.resolve('bidding-test-job');
        },
      },
    },
  ],
  exports: [QueueService],
})
class FakeQueueModule {}

let moduleRef: TestingModule;
let bidding: BiddingService;
let databaseReady = false;
const prisma = new PrismaService();

const ids = {
  customer: randomUUID(),
  service: randomUUID(),
  owners: Array.from({ length: 5 }, () => randomUUID()),
  businesses: Array.from({ length: 5 }, () => randomUUID()),
  workers: Array.from({ length: 5 }, () => randomUUID()),
  awardJob: randomUUID(),
  fiveBidJob: randomUUID(),
  expiredJob: randomUUID(),
  zeroBidJob: randomUUID(),
};
const jobIds = [ids.awardJob, ids.fiveBidJob, ids.expiredJob, ids.zeroBidJob];

const snapshot = JSON.stringify({
  base: '0',
  multiplier: '1.00',
  ruleLabel: null,
  total: '0',
});
const phoneBase = Number(String(Date.now()).slice(-7));

function phone(index: number): string {
  return `+97798${String(phoneBase + index).padStart(8, '0')}`;
}

async function insertQuoteJob(
  id: string,
  scheduledStart: Date,
  closesAt: Date,
): Promise<void> {
  const scheduledEnd = new Date(scheduledStart.getTime() + 60 * 60_000);
  await prisma.$executeRaw`
    insert into jobs
      (id, lane, status, customer_id, service_id, category, address_point,
       landmark, ward, requires_female_worker, scheduled_start, scheduled_end,
       price_snapshot, bidding_closes_at)
    values
      (${id}::uuid, 'QUOTE', 'BIDDING', ${ids.customer}::uuid, ${ids.service}::uuid,
       'CLEANING', st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography,
       'Bidding test landmark', '5', false, ${scheduledStart}, ${scheduledEnd},
       ${snapshot}::jsonb, ${closesAt})`;
}

beforeAll(async () => {
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      PrismaModule,
      FakeQueueModule,
      BiddingModule,
    ],
  }).compile();
  await moduleRef.init();
  bidding = moduleRef.get(BiddingService);

  await prisma.$executeRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${ids.customer}::uuid, ${phone(20)}, 'CUSTOMER', 'Bidding Customer', 'ACTIVE')`;
  for (let index = 0; index < ids.owners.length; index += 1) {
    await prisma.$executeRaw`
      insert into users (id, phone_e164, role, display_name, status)
      values (${ids.owners[index]}::uuid, ${phone(index)}, 'PROVIDER_ADMIN',
              ${`Bid Owner ${index}`}, 'ACTIVE')`;
  }

  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min, lane, active)
    values (${ids.service}::uuid, 'CLEANING', ${`Bidding clean ${Date.now()}`},
            100000, 60, 'BOTH', true)`;

  for (let index = 0; index < ids.businesses.length; index += 1) {
    await prisma.$executeRaw`
      insert into provider_businesses
        (id, legal_name, pan, owner_user_id, base_point, service_radius_m, status)
      values
        (${ids.businesses[index]}::uuid, ${`Bid Business ${index}`},
         ${`BID-${Date.now()}-${index}`}, ${ids.owners[index]}::uuid,
         st_setsrid(st_makepoint(85.324, 27.7172), 4326)::geography, 8000, 'ACTIVE')`;
    await prisma.$executeRaw`
      insert into workers (id, business_id, first_name, last_initial, gender, active)
      values (${ids.workers[index]}::uuid, ${ids.businesses[index]}::uuid,
              ${`Worker${index}`}, 'B', 'F', true)`;
    await prisma.$executeRaw`
      insert into business_services (business_id, service_id)
      values (${ids.businesses[index]}::uuid, ${ids.service}::uuid)`;
    await prisma.$executeRaw`
      insert into credit_accounts (business_id, billing_mode, balance, credit_limit)
      values (${ids.businesses[index]}::uuid, 'PREPAID', 100, 0)`;
  }
  await prisma.$executeRaw`
    insert into provider_quality_scores
      (business_id, composite, rebook_rate, acceptance_rate)
    values (${ids.businesses[0]}::uuid, 4.5000, 0.8700, 0.9000)`;

  await insertQuoteJob(
    ids.awardJob,
    new Date('2035-01-10T04:15:00.000Z'),
    new Date('2099-01-01T00:00:00.000Z'),
  );
  await insertQuoteJob(
    ids.fiveBidJob,
    new Date('2035-02-10T04:15:00.000Z'),
    new Date('2099-01-01T00:00:00.000Z'),
  );
  await insertQuoteJob(
    ids.expiredJob,
    new Date('2035-03-10T04:15:00.000Z'),
    new Date('2000-01-01T00:00:00.000Z'),
  );
  await insertQuoteJob(
    ids.zeroBidJob,
    new Date('2035-04-10T04:15:00.000Z'),
    new Date('2000-01-01T00:00:00.000Z'),
  );

  databaseReady = true;
});

afterAll(async () => {
  if (databaseReady) {
    // Append-only triggers block their own fixtures. Teardown is the sole bypass.
    await prisma.$executeRawUnsafe(
      'alter table credit_ledger disable trigger credit_ledger_no_update_or_delete',
    );
    await prisma.$executeRawUnsafe(
      'alter table job_events disable trigger job_events_no_update_or_delete',
    );
    for (const jobId of jobIds) {
      await prisma.$executeRaw`delete from credit_ledger where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from bids where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from stored_files where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from job_events where job_id = ${jobId}::uuid`;
      await prisma.$executeRaw`delete from jobs where id = ${jobId}::uuid`;
    }
    await prisma.$executeRawUnsafe(
      'alter table job_events enable trigger job_events_no_update_or_delete',
    );
    await prisma.$executeRawUnsafe(
      'alter table credit_ledger enable trigger credit_ledger_no_update_or_delete',
    );
    for (let index = 0; index < ids.businesses.length; index += 1) {
      await prisma.$executeRaw`
        delete from sms_outbox where to_e164 = ${phone(index)}`;
      await prisma.$executeRaw`
        delete from provider_quality_scores where business_id = ${ids.businesses[index]}::uuid`;
      await prisma.$executeRaw`
        delete from credit_accounts where business_id = ${ids.businesses[index]}::uuid`;
      await prisma.$executeRaw`
        delete from business_services where business_id = ${ids.businesses[index]}::uuid`;
      await prisma.$executeRaw`delete from workers where id = ${ids.workers[index]}::uuid`;
      await prisma.$executeRaw`
        delete from provider_businesses where id = ${ids.businesses[index]}::uuid`;
    }
    await prisma.$executeRaw`delete from sms_outbox where to_e164 = ${phone(20)}`;
    await prisma.$executeRaw`delete from services where id = ${ids.service}::uuid`;
    for (const ownerId of ids.owners) {
      await prisma.$executeRaw`delete from users where id = ${ownerId}::uuid`;
    }
    await prisma.$executeRaw`delete from users where id = ${ids.customer}::uuid`;
  }
  await prisma.$disconnect();
  await moduleRef?.close();
});

beforeEach(() => {
  sent.length = 0;
});

describe('blind bidding and award', () => {
  it('serialises every competitor without amountPaisa (§16 CI guarantee)', async () => {
    await bidding.submitBid(ids.awardJob, ids.businesses[0], {
      amountPaisa: '100000',
      etaNote: 'Can start at 10am',
    });
    await bidding.submitBid(ids.awardJob, ids.businesses[1], {
      amountPaisa: '200000',
      etaNote: 'Two-person crew',
    });

    const json = JSON.parse(
      JSON.stringify(await bidding.listProviderBids(ids.awardJob, ids.businesses[0])),
    ) as Record<string, unknown>[];
    expect(json.find((bid) => bid.mine === true)).toMatchObject({
      mine: true,
      amountPaisa: '100000',
    });
    const competitors = json.filter((bid) => bid.mine === false);
    expect(competitors).toHaveLength(1);
    expect(competitors.every((bid) => !Object.hasOwn(bid, 'amountPaisa'))).toBe(true);
  });

  it('charges only the winner, once, while bidding and losing stay free', async () => {
    const balancesBefore = await prisma.$queryRaw<{ business_id: string; balance: number }[]>`
      select business_id, balance from credit_accounts
       where business_id in (${ids.businesses[0]}::uuid, ${ids.businesses[1]}::uuid)
       order by business_id`;
    const [free] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from credit_ledger where job_id = ${ids.awardJob}::uuid`;
    expect(free?.count).toBe(0);

    const customerView = await bidding.listCustomerBids(ids.awardJob, ids.customer);
    expect(customerView[0]).toMatchObject({
      businessName: 'Bid Business 0',
      amountPaisa: '100000',
      wouldRebookPct: 87,
    });
    expect(JSON.stringify(customerView)).not.toContain('phone');

    const winner = customerView.find((bid) => bid.businessId === ids.businesses[0])!;
    await expect(
      bidding.award(ids.awardJob, ids.customer, ids.customer, { bidId: winner.id }),
    ).resolves.toEqual({ creditsCharged: 5 });
    await expect(
      bidding.award(ids.awardJob, ids.customer, ids.customer, { bidId: winner.id }),
    ).resolves.toEqual({ creditsCharged: 5 });

    const [charge] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from credit_ledger
       where job_id = ${ids.awardJob}::uuid and reason = 'JOB_CHARGE'`;
    expect(charge?.count).toBe(1);

    const balancesAfter = await prisma.$queryRaw<{ business_id: string; balance: number }[]>`
      select business_id, balance from credit_accounts
       where business_id in (${ids.businesses[0]}::uuid, ${ids.businesses[1]}::uuid)
       order by business_id`;
    const before = new Map(balancesBefore.map((row) => [row.business_id, row.balance]));
    const after = new Map(balancesAfter.map((row) => [row.business_id, row.balance]));
    expect(after.get(ids.businesses[0])).toBe(before.get(ids.businesses[0])! - 5);
    expect(after.get(ids.businesses[1])).toBe(before.get(ids.businesses[1]));

    const statuses = await prisma.$queryRaw<{ business_id: string; status: string }[]>`
      select business_id, status from bids where job_id = ${ids.awardJob}::uuid`;
    expect(statuses.find((bid) => bid.business_id === ids.businesses[0])?.status).toBe('WON');
    expect(statuses.find((bid) => bid.business_id === ids.businesses[1])?.status).toBe('LOST');
  });
});

describe('bid window', () => {
  it('closes immediately at five bids and enqueues the close worker', async () => {
    for (let index = 0; index < ids.businesses.length; index += 1) {
      await bidding.submitBid(ids.fiveBidJob, ids.businesses[index], {
        amountPaisa: String(100000 + index),
      });
    }

    expect(sent).toContainEqual({
      name: QUEUE.biddingClose,
      data: { jobId: ids.fiveBidJob },
    });
    const [window] = await prisma.$queryRaw<{ closed: boolean }[]>`
      select bidding_closes_at <= now() as closed from jobs
       where id = ${ids.fiveBidJob}::uuid`;
    expect(window?.closed).toBe(true);
    await expect(
      bidding.submitBid(ids.fiveBidJob, ids.businesses[0], { amountPaisa: '99999' }),
    ).rejects.toMatchObject({ response: { code: 'BIDDING_CLOSED' } });
  });

  it('uses database time to reject a late bid even when the app clock is behind', async () => {
    const appClock = vi.spyOn(Date, 'now').mockReturnValue(0);
    await expect(
      bidding.submitBid(ids.expiredJob, ids.businesses[2], { amountPaisa: '100000' }),
    ).rejects.toMatchObject({ response: { code: 'BIDDING_CLOSED' } });
    appClock.mockRestore();

    const [row] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from bids where job_id = ${ids.expiredJob}::uuid`;
    expect(row?.count).toBe(0);
  });

  it('expires a zero-bid job and queues the customer SMS with an Express alternative', async () => {
    await bidding.closeBidding(ids.zeroBidJob);

    const [job] = await prisma.$queryRaw<{ status: string }[]>`
      select status from jobs where id = ${ids.zeroBidJob}::uuid`;
    expect(job?.status).toBe('EXPIRED');
    const [event] = await prisma.$queryRaw<{ to_status: string; reason_code: string }[]>`
      select to_status, reason_code from job_events
       where job_id = ${ids.zeroBidJob}::uuid order by id desc limit 1`;
    expect(event).toEqual({ to_status: 'EXPIRED', reason_code: 'NO_BIDS' });
    const [sms] = await prisma.$queryRaw<{ vars: { expressServiceId: string } }[]>`
      select vars from sms_outbox where to_e164 = ${phone(20)} order by id desc limit 1`;
    expect(sms?.vars.expressServiceId).toBe(ids.service);
  });
});

describe('quote posting', () => {
  it('posts, opens, fans out, and schedules the 12-hour close after commit', async () => {
    const view = await bidding.createQuote(ids.customer, {
      serviceId: ids.service,
      category: 'CLEANING',
      description: 'Deep clean the kitchen cabinets and tiled floor.',
      scheduledStart: '2036-01-10T04:15:00.000Z',
      address: {
        lat: 27.7172,
        lng: 85.324,
        landmark: 'Opposite the pipal tree',
        ward: '5',
      },
      requiresFemaleWorker: false,
      photoIds: [],
    });
    jobIds.push(view.id);

    expect(view).toMatchObject({ lane: 'QUOTE', status: 'BIDDING' });
    expect(view.biddingClosesAt).not.toBeNull();
    expect(sent).toContainEqual({
      name: QUEUE.biddingClose,
      data: { jobId: view.id },
      at: new Date(view.biddingClosesAt!),
    });
    const transitions = await prisma.$queryRaw<{ from_status: string; to_status: string }[]>`
      select from_status, to_status from job_events
       where job_id = ${view.id}::uuid order by id`;
    expect(transitions).toEqual([
      { from_status: 'DRAFT', to_status: 'POSTED' },
      { from_status: 'POSTED', to_status: 'BIDDING' },
    ]);

    const lead = (await bidding.listLeads(ids.businesses[0])).find(
      (candidate) => candidate.jobId === view.id,
    );
    expect(lead).toMatchObject({
      description: 'Deep clean the kitchen cabinets and tiled floor.',
      photoIds: [],
    });
    expect(JSON.stringify(lead)).not.toContain('phone');
  });

  it('requires a photo for repair-category jobs', async () => {
    await expect(
      bidding.createQuote(ids.customer, {
        category: 'REPAIR',
        description: 'The kitchen tap is leaking under the sink.',
        scheduledStart: '2036-01-10T04:15:00.000Z',
        address: {
          lat: 27.7172,
          lng: 85.324,
          landmark: 'Opposite the pipal tree',
          ward: '5',
        },
        requiresFemaleWorker: false,
        photoIds: [],
      }),
    ).rejects.toMatchObject({ response: { code: 'REPAIR_PHOTO_REQUIRED' } });
  });
});
