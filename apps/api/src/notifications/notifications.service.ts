import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TransactionHost } from '@househelp/db';
import type { TemplateKey } from '@househelp/adapters';

/**
 * Every send lands in `sms_outbox` first (§19). Nothing calls a gateway directly:
 * the outbox is where retries, the per-user daily cap and the global ceiling get
 * enforced, and a runaway retry loop on a bad number is a real overnight cost.
 *
 * The dispatcher that drains this table lives in the worker (Sprint 10).
 */
const FALLBACK_TEMPLATES: Record<string, string> = {
  OTP: 'Your househelp code is {code}. Valid 5 minutes. Do not share it.',
};

@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    private readonly txHost: TransactionHost,
    private readonly config: ConfigService,
  ) {}

  /** Renders against the DB-managed template so ops can edit copy without a deploy. */
  async enqueue(
    toE164: string,
    template: TemplateKey,
    vars: Record<string, string>,
  ): Promise<void> {
    const db = this.txHost.db;

    const rows = await db.$queryRaw<{ body: string }[]>`
      select body from sms_templates where key = ${template}`;
    const raw = rows[0]?.body ?? FALLBACK_TEMPLATES[template] ?? template;

    const body = Object.entries(vars).reduce(
      (acc, [k, v]) => acc.replaceAll(`{${k}}`, v),
      raw,
    );

    await db.$executeRaw`
      insert into sms_outbox (to_e164, template_key, vars, body)
      values (${toE164}, ${template}, ${JSON.stringify(vars)}::jsonb, ${body})`;

    // Dev has no SMS gateway; without this the OTP is unreachable. Never in prod —
    // the code is a credential.
    if (this.config.get<string>('NODE_ENV') !== 'production') {
      this.log.debug(`[dev sms] ${toE164}: ${body}`);
    }
  }
}
