import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import sharp from 'sharp';
import { StoredFileView, type UserRole } from '@househelp/contracts';
import { PrismaService } from '@househelp/db';
import { JwtStrategy } from '../src/auth/jwt.strategy';
import { FilesModule } from '../src/files/files.module';
import { FilesService } from '../src/files/files.service';

let app: INestApplication;
let files: FilesService;
let jwt: JwtService;
let storageRoot: string;
let databaseReady = false;
const prisma = new PrismaService();

const originalStorageRoot = process.env.STORAGE_ROOT;
const originalFileKey = process.env.FILE_ENC_KEY;
const originalJwtSecret = process.env.JWT_ACCESS_SECRET;

const users = {
  owner: randomUUID(),
  stranger: randomUUID(),
  ops: randomUUID(),
};

let ownerToken = '';
let strangerToken = '';
let opsToken = '';
let photoId = '';
let idDocId = '';

const http = () => request(app.getHttpServer());
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function token(userId: string, role: UserRole): Promise<string> {
  return jwt.signAsync(
    { sub: userId, role },
    { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 600 },
  );
}

beforeAll(async () => {
  storageRoot = await mkdtemp(join(tmpdir(), 'househelp-files-'));
  process.env.STORAGE_ROOT = storageRoot;
  process.env.FILE_ENC_KEY = randomBytes(32).toString('base64');
  process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      PassportModule.register({ defaultStrategy: 'jwt' }),
      JwtModule.register({}),
      FilesModule,
    ],
    providers: [JwtStrategy],
  }).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  files = moduleRef.get(FilesService);
  jwt = moduleRef.get(JwtService);

  await prisma.$queryRaw`
    insert into users (id, phone_e164, role, display_name, status)
    values (${users.owner}::uuid, ${`+977970${Date.now()}`}, 'CUSTOMER', 'Files Owner', 'ACTIVE'),
           (${users.stranger}::uuid, ${`+977971${Date.now()}`}, 'CUSTOMER', 'Files Stranger', 'ACTIVE'),
           (${users.ops}::uuid, ${`+977972${Date.now()}`}, 'OPS', 'Files Ops', 'ACTIVE')`;
  databaseReady = true;

  ownerToken = await token(users.owner, 'CUSTOMER');
  strangerToken = await token(users.stranger, 'CUSTOMER');
  opsToken = await token(users.ops, 'OPS');
});

afterAll(async () => {
  if (databaseReady) {
    await prisma.$queryRaw`
      delete from file_access_log
       where file_id in (select id from stored_files where owner_user_id = ${users.owner}::uuid)`;
    await prisma.$queryRaw`delete from customer_profiles where user_id = ${users.owner}::uuid`;
    await prisma.$queryRaw`delete from stored_files where owner_user_id = ${users.owner}::uuid`;
    await prisma.$queryRaw`
      delete from users where id in (${users.owner}::uuid, ${users.stranger}::uuid, ${users.ops}::uuid)`;
  }
  await prisma.$disconnect();
  await app?.close();
  if (storageRoot) await rm(storageRoot, { recursive: true, force: true });

  if (originalStorageRoot === undefined) delete process.env.STORAGE_ROOT;
  else process.env.STORAGE_ROOT = originalStorageRoot;
  if (originalFileKey === undefined) delete process.env.FILE_ENC_KEY;
  else process.env.FILE_ENC_KEY = originalFileKey;
  if (originalJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
  else process.env.JWT_ACCESS_SECRET = originalJwtSecret;
});

describe('FilesModule', () => {
  it('strips EXIF, including GPS, and bounds an uploaded JPEG at 1600px', async () => {
    const jpeg = await sharp({
      create: { width: 2200, height: 1200, channels: 3, background: '#729c52' },
    })
      .jpeg()
      .withMetadata({
        orientation: 6,
        exif: {
          IFD0: { Make: 'Integration Test Phone' },
          GPS: {
            GPSLatitudeRef: 'N',
            GPSLatitude: '27/1 43/1 0/1',
            GPSLongitudeRef: 'E',
            GPSLongitude: '85/1 19/1 0/1',
          },
        },
      })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();

    const response = await http()
      .post('/files')
      .set(auth(ownerToken))
      .field('kind', 'JOB_BEFORE')
      .attach('file', jpeg, { filename: 'home.jpg', contentType: 'image/jpeg' })
      .expect(201);
    const stored = StoredFileView.parse(response.body);
    photoId = stored.id;

    const [row] = await prisma.$queryRaw<{ rel_path: string }[]>`
      select rel_path from stored_files where id = ${photoId}::uuid`;
    const output = await readFile(join(storageRoot, row.rel_path));
    const metadata = await sharp(output).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBeLessThanOrEqual(1600);
    expect(metadata.height).toBeLessThanOrEqual(1600);
    expect(metadata.exif).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
  });

  it('rejects bytes that only claim to be PNG', async () => {
    await http()
      .post('/files')
      .set(auth(ownerToken))
      .field('kind', 'WORKER_PHOTO')
      .attach('file', Buffer.from('not a png'), {
        filename: 'claim.png',
        contentType: 'image/png',
      })
      .expect(400);
  });

  it('encrypts an ID document on disk and streams the original plaintext', async () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n');
    const response = await http()
      .post('/files')
      .set(auth(ownerToken))
      .field('kind', 'ID_DOC')
      .attach('file', pdf, { filename: 'citizenship.pdf', contentType: 'application/pdf' })
      .expect(201);
    const stored = StoredFileView.parse(response.body);
    idDocId = stored.id;

    const [row] = await prisma.$queryRaw<
      { rel_path: string; encrypted: boolean; sha256: string }[]
    >`select rel_path, encrypted, sha256 from stored_files where id = ${idDocId}::uuid`;
    const encrypted = await readFile(join(storageRoot, row.rel_path));
    expect(row.encrypted).toBe(true);
    expect(encrypted.equals(pdf)).toBe(false);

    const download = await http()
      .get(`/files/${idDocId}`)
      .set(auth(ownerToken))
      .expect('Content-Type', /application\/pdf/)
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    expect(Buffer.from(download.body).equals(pdf)).toBe(true);
  });

  it('logs every ID document read but does not log a non-ID read', async () => {
    const [before] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from file_access_log where file_id = ${idDocId}::uuid`;
    await http().get(`/files/${idDocId}`).set(auth(ownerToken)).expect(200);
    const [after] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from file_access_log where file_id = ${idDocId}::uuid`;
    expect(after.count).toBe(before.count + 1);

    await http().get(`/files/${photoId}`).set(auth(ownerToken)).expect(200);
    const [photoLogs] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from file_access_log where file_id = ${photoId}::uuid`;
    expect(photoLogs.count).toBe(0);
  });

  it('returns 403 to a non-owner and 200 to ops', async () => {
    const [before] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from file_access_log where file_id = ${idDocId}::uuid`;
    await http().get(`/files/${idDocId}`).set(auth(strangerToken)).expect(403);
    const [afterDenied] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from file_access_log where file_id = ${idDocId}::uuid`;
    expect(afterDenied.count).toBe(before.count);

    await http().get(`/files/${idDocId}`).set(auth(opsToken)).expect(200);
    const [afterOps] = await prisma.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from file_access_log where file_id = ${idDocId}::uuid`;
    expect(afterOps.count).toBe(before.count + 1);
  });

  it('purges an ID image 90 days after verification but keeps verified_at and sha256', async () => {
    await prisma.$queryRaw`
      insert into customer_profiles (user_id, id_doc_id, verified_at)
      values (${users.owner}::uuid, ${idDocId}::uuid, now() - interval '91 days')`;
    const [before] = await prisma.$queryRaw<{ rel_path: string; sha256: string }[]>`
      select rel_path, sha256 from stored_files where id = ${idDocId}::uuid`;

    await expect(files.deleteExpiredIdDocs()).resolves.toBe(1);
    await expect(readFile(join(storageRoot, before.rel_path))).rejects.toThrow();

    const [after] = await prisma.$queryRaw<
      { bytes: number; sha256: string; verified_at: Date }[]
    >`
      select f.bytes, f.sha256, cp.verified_at
        from stored_files f join customer_profiles cp on cp.id_doc_id = f.id
       where f.id = ${idDocId}::uuid`;
    expect(after.bytes).toBe(0);
    expect(after.sha256).toBe(before.sha256);
    expect(after.verified_at).toBeInstanceOf(Date);
  });
});

