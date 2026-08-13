import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { PrismaService } from '@househelp/db';
import { AppModule } from '../src/app.module';

/**
 * Boots the real app with guards enabled against a real Postgres — the OTP hash,
 * the single-use predicate and the refresh-family revocation all live in SQL, so a
 * mocked database would test nothing that matters (§23).
 */
let app: INestApplication;
const prisma = new PrismaService();

/** Fresh number per run: the per-phone hourly limit is real and would leak between runs. */
const phone = `+9779${String(randomInt(600_000_000, 899_999_999))}`;

const http = () => request(app.getHttpServer());

/** The OTP is never returned by the API — read it the way SMS would deliver it. */
async function latestCode(forPhone = phone): Promise<string> {
  const [row] = await prisma.$queryRaw<{ body: string }[]>`
    select body from sms_outbox where to_e164 = ${forPhone} order by id desc limit 1`;
  return /(\d{6})/.exec(row?.body ?? '')?.[1] ?? '';
}

/** Requests a code and returns it, so each test owns the code it consumes. */
async function requestCode(): Promise<string> {
  await http().post('/auth/otp/request').send({ phone }).expect(204);
  return latestCode();
}

/** Codes are single-use; hold each one rather than re-reading "the latest". */
const codes: string[] = [];

const cookiesFrom = (res: request.Response): string[] =>
  (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

const pick = (jar: string[], name: string): string =>
  jar.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.use(cookieParser());
  await app.init();
});

afterAll(async () => {
  await prisma.$executeRaw`delete from sms_outbox where to_e164 = ${phone}`;
  await prisma.$executeRaw`delete from otp_codes where phone_e164 = ${phone}`;
  await prisma.$executeRaw`
    delete from refresh_tokens where user_id in (select id from users where phone_e164 = ${phone})`;
  await prisma.$executeRaw`
    delete from customer_profiles where user_id in (select id from users where phone_e164 = ${phone})`;
  await prisma.$executeRaw`delete from users where phone_e164 = ${phone}`;
  await prisma.$disconnect();
  await app.close();
});

describe('health', () => {
  it('is public — a liveness probe carries no cookie', async () => {
    await http().get('/healthz').expect(200);
  });

  it('readyz reports the database', async () => {
    const res = await http().get('/readyz').expect(200);
    expect(res.body.info.database.status).toBe('up');
  });
});

describe('POST /auth/otp/request', () => {
  it('rejects a non-Nepali number at the boundary', async () => {
    await http().post('/auth/otp/request').send({ phone: '+14155550123' }).expect(400);
  });

  it('sends a code without revealing it in the response', async () => {
    const res = await http().post('/auth/otp/request').send({ phone }).expect(204);
    expect(JSON.stringify(res.body)).not.toMatch(/\d{6}/);
    codes.push(await latestCode());
    expect(codes[0]).toMatch(/^\d{6}$/);
  });

  it('never stores the code in plaintext', async () => {
    const code = codes[0];
    const [row] = await prisma.$queryRaw<{ code_hash: string }[]>`
      select code_hash from otp_codes where phone_e164 = ${phone} order by created_at desc limit 1`;
    expect(row.code_hash).not.toContain(code);
    expect(row.code_hash.startsWith('$2')).toBe(true); // bcrypt via pgcrypto
  });
});

describe('POST /auth/otp/verify', () => {
  it('rejects a wrong code', async () => {
    const wrong = String((Number(codes[0]) + 1) % 1_000_000).padStart(6, '0');
    const res = await http().post('/auth/otp/verify').send({ phone, code: wrong }).expect(401);
    expect(res.body.code).toBe('OTP_INVALID');
  });

  it('signs in, creates the customer, and sets httpOnly cookies', async () => {
    const res = await http()
      .post('/auth/otp/verify')
      .send({ phone, code: codes[0] })
      .expect(201);

    expect(res.body).toMatchObject({ role: 'CUSTOMER', status: 'ACTIVE' });
    expect(res.body.userId).toBeTruthy();

    const jar = cookiesFrom(res);
    expect(pick(jar, 'access_token')).toBeTruthy();
    expect(pick(jar, 'refresh_token')).toBeTruthy();
    for (const c of jar) expect(c).toMatch(/HttpOnly/i);

    const [profile] = await prisma.$queryRaw<{ n: number }[]>`
      select count(*)::int as n from customer_profiles where user_id = ${res.body.userId}::uuid`;
    expect(profile.n).toBe(1);
  });

  it('refuses to replay a consumed code', async () => {
    const [row] = await prisma.$queryRaw<{ n: number }[]>`
      select count(*)::int as n from otp_codes
       where phone_e164 = ${phone} and consumed_at is not null`;
    expect(row.n).toBe(1);

    await http().post('/auth/otp/verify').send({ phone, code: codes[0] }).expect(401);
  });
});

describe('rate limiting (§14.5)', () => {
  it('allows 3 codes per phone per hour and then stops', async () => {
    // One was already spent above, so two more succeed and the fourth is refused.
    codes.push(await requestCode());
    codes.push(await requestCode());
    const res = await http().post('/auth/otp/request').send({ phone }).expect(429);
    expect(res.body.code).toBe('OTP_RATE_LIMITED');
  });
});

describe('sessions', () => {
  let access = '';
  let refresh = '';

  it('signs in fresh for the session tests', async () => {
    // The hourly allowance is spent; consume one of the codes already issued.
    const res = await http()
      .post('/auth/otp/verify')
      .send({ phone, code: codes[2] })
      .expect(201);
    const jar = cookiesFrom(res);
    access = pick(jar, 'access_token');
    refresh = pick(jar, 'refresh_token');
    expect(refresh).toBeTruthy();
  });

  it('rejects /auth/me without a cookie — guards fail closed', async () => {
    await http().get('/auth/me').expect(401);
  });

  it('accepts the access cookie', async () => {
    const res = await http().get('/auth/me').set('Cookie', access).expect(200);
    expect(res.body.role).toBe('CUSTOMER');
  });

  it('accepts the same token as a Bearer header — dual transport for mobile', async () => {
    const token = access.split('=')[1];
    const res = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.role).toBe('CUSTOMER');
  });

  it('rotates the refresh token, invalidating the old one', async () => {
    const res = await http().post('/auth/refresh').set('Cookie', refresh).expect(204);
    const rotated = pick(cookiesFrom(res), 'refresh_token');
    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(refresh);

    // Replaying the burnt token is the theft signal.
    await http().post('/auth/refresh').set('Cookie', refresh).expect(401);

    // …and it takes the whole family with it, so the thief's fresh token is dead too.
    await http().post('/auth/refresh').set('Cookie', rotated).expect(401);
  });

  it('logout revokes the family and clears the cookies', async () => {
    const login = await http()
      .post('/auth/otp/verify')
      .send({ phone, code: codes[1] })
      .expect(201);
    const jar = cookiesFrom(login);
    const r = pick(jar, 'refresh_token');

    const out = await http().post('/auth/logout').set('Cookie', r).expect(204);
    for (const c of cookiesFrom(out)) expect(c).toMatch(/=;|Expires=Thu, 01 Jan 1970/i);

    await http().post('/auth/refresh').set('Cookie', r).expect(401);
  });
});
