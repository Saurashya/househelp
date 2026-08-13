import { randomInt } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { NotificationsService } from '../notifications/notifications.service';
import { OtpRateLimitedException, OtpInvalidException } from './auth.errors';

/**
 * §14.5: 6 digits, 5-minute TTL, hashed with pgcrypto, single-use, max 5 verify
 * attempts, 3 requests per hour per phone.
 *
 * The per-phone limit is counted off `otp_codes` rather than a separate counter
 * table — the rows and the index already exist, and a second source of truth for
 * the same fact is one more thing to drift.
 */
const CODE_TTL_MIN = 5;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_REQUESTS_PER_HOUR = 3;

@Injectable()
export class OtpService {
  private readonly log = new Logger(OtpService.name);

  constructor(
    private readonly txHost: TransactionHost,
    private readonly notifications: NotificationsService,
  ) {}

  async request(phoneE164: string): Promise<void> {
    const db = this.txHost.db;

    const [{ count }] = await db.$queryRaw<{ count: number }[]>`
      select count(*)::int as count
        from otp_codes
       where phone_e164 = ${phoneE164}
         and created_at > now() - interval '1 hour'`;

    if (count >= MAX_REQUESTS_PER_HOUR) throw new OtpRateLimitedException();

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');

    // crypt() + gen_salt('bf') — the plaintext never lands in a row, and the
    // comparison happens in the database.
    await db.$executeRaw`
      insert into otp_codes (phone_e164, code_hash, expires_at)
      values (${phoneE164}, crypt(${code}, gen_salt('bf')),
              now() + make_interval(mins => ${CODE_TTL_MIN}::int))`;

    await this.notifications.enqueue(phoneE164, 'OTP', { code });
  }

  /**
   * Consumes the newest live code for the phone. Returns nothing on success and
   * throws on any failure — a caller must not be able to tell "wrong code" from
   * "no code", which is free enumeration otherwise.
   */
  async verify(phoneE164: string, code: string): Promise<void> {
    const db = this.txHost.db;

    const [row] = await db.$queryRaw<{ id: string; matches: boolean; attempts: number }[]>`
      select id, (code_hash = crypt(${code}, code_hash)) as matches, attempts
        from otp_codes
       where phone_e164 = ${phoneE164}
         and consumed_at is null
         and expires_at > now()
         and attempts < ${MAX_VERIFY_ATTEMPTS}
       order by created_at desc
       limit 1
       for update`;

    if (!row) throw new OtpInvalidException();

    if (!row.matches) {
      await db.$executeRaw`update otp_codes set attempts = attempts + 1 where id = ${row.id}::uuid`;
      throw new OtpInvalidException();
    }

    // Single-use: the same code can never be replayed, even in a race — the
    // `consumed_at is null` predicate is the compare-and-swap.
    const consumed = await db.$executeRaw`
      update otp_codes set consumed_at = now()
       where id = ${row.id}::uuid and consumed_at is null`;

    if (consumed === 0) throw new OtpInvalidException();
  }
}
