import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { PrismaService } from '@househelp/db';
import { AppModule } from '../src/app.module';

/**
 * The pricing maths is unit-tested in packages/core. What only a real database can
 * prove is the seam: tstzrange containment, the numeric(4,2) multiplier surviving as
 * text, and bigint paisa never passing through a float.
 */
let app: INestApplication;
const prisma = new PrismaService();

const serviceId = randomUUID();
const ruleId = randomUUID();
const name = `Test deep clean ${Date.now()}`;

const http = () => request(app.getHttpServer());

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.use(cookieParser());
  await app.init();

  await prisma.$executeRaw`
    insert into services (id, category, name, base_price_paisa, duration_min, lane)
    values (${serviceId}::uuid, 'CLEANING', ${name}, 150000, 120, 'BOTH')`;
});

afterAll(async () => {
  await prisma.$executeRaw`delete from price_rules where id = ${ruleId}::uuid`;
  await prisma.$executeRaw`delete from services where id = ${serviceId}::uuid`;
  await prisma.$disconnect();
  await app.close();
});

describe('GET /services', () => {
  it('is public and lists active services with paisa as a string', async () => {
    const res = await http().get('/services').expect(200);
    const svc = res.body.find((s: { id: string }) => s.id === serviceId);
    expect(svc).toMatchObject({ basePricePaisa: '150000', durationMin: 120 });
    expect(typeof svc.basePricePaisa).toBe('string');
  });
});

describe('POST /quotes/price', () => {
  const at = '2026-10-15T04:00:00.000Z';

  it('returns the base price when no rule applies', async () => {
    const res = await http()
      .post('/quotes/price')
      .send({ serviceId, scheduledStart: at })
      .expect(200);
    expect(res.body).toEqual({
      base: '150000',
      multiplier: '1.00',
      ruleLabel: null,
      total: '150000',
    });
  });

  it('applies a surge rule and names the reason', async () => {
    await prisma.$executeRaw`
      insert into price_rules (id, service_id, label, multiplier, active_range, priority)
      values (${ruleId}::uuid, ${serviceId}::uuid, 'Festival demand +50%', 1.50,
              tstzrange('2026-10-01T00:00:00Z'::timestamptz, '2026-11-01T00:00:00Z'::timestamptz, '[)'),
              10)`;

    const res = await http()
      .post('/quotes/price')
      .send({ serviceId, scheduledStart: at })
      .expect(200);

    // The customer must see the reason string before confirming (§11.2).
    expect(res.body).toEqual({
      base: '150000',
      multiplier: '1.50',
      ruleLabel: 'Festival demand +50%',
      total: '225000',
    });
  });

  it('ignores a rule whose range has not started', async () => {
    const res = await http()
      .post('/quotes/price')
      .send({ serviceId, scheduledStart: '2026-09-30T04:00:00.000Z' })
      .expect(200);
    expect(res.body.multiplier).toBe('1.00');
  });

  it('404s an unknown service instead of quoting zero', async () => {
    await http()
      .post('/quotes/price')
      .send({ serviceId: randomUUID(), scheduledStart: at })
      .expect(404);
  });

  it('rejects a malformed body at the boundary', async () => {
    await http().post('/quotes/price').send({ serviceId: 'not-a-uuid' }).expect(400);
  });
});
