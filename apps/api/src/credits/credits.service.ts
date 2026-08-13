import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUniqueViolation, TransactionHost } from '@househelp/db';
import { idempotency, type IdempotencyKey } from '@househelp/core';
import {
  CreditBalanceView,
  type ApproveTopup,
  type BillingMode,
  type CreateTopup,
  type CreditReason,
  type RejectTopup,
} from '@househelp/contracts';
import { NotificationsService } from '../notifications/notifications.service';

export interface CreditMutation {
  businessId: string;
  delta: number;
  reason: CreditReason;
  idempotencyKey: IdempotencyKey;
  jobId?: string;
  actorUserId?: string;
  note?: string;
}

export interface CreditResult {
  applied: boolean;
  balanceAfter: number;
}

export interface ReconciliationDrift {
  businessId: string;
  balance: number;
  ledgerBalance: bigint;
}

interface CreditAccountRow {
  balance: number;
  credit_limit: number;
  billing_mode: BillingMode;
}

interface TopupReviewRow {
  id: string;
  business_id: string;
  amount_npr: number;
  credits: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  phone_e164: string;
}

@Injectable()
export class CreditsService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly notifications: NotificationsService,
  ) {}

  /** The only write path to credit balances (§8). */
  async apply(m: CreditMutation): Promise<CreditResult> {
    try {
      return await this.txHost.run(async () => {
        const db = this.txHost.db;

        const existing = await db.creditLedger.findUnique({
          where: { idempotencyKey: m.idempotencyKey },
          select: { balanceAfter: true },
        });
        if (existing) return { applied: false, balanceAfter: existing.balanceAfter };

        const [account] = await db.$queryRaw<CreditAccountRow[]>`
          select balance, credit_limit, billing_mode
            from credit_accounts
           where business_id = ${m.businessId}::uuid
           for update`;
        if (!account) {
          throw new NotFoundException({
            code: 'CREDIT_ACCOUNT_NOT_FOUND',
            message: 'Credit account not found.',
          });
        }

        const next = account.balance + m.delta;
        const floor = account.billing_mode === 'POSTPAID' ? -account.credit_limit : 0;
        if (next < floor) {
          throw new ConflictException({
            code: 'INSUFFICIENT_CREDITS',
            balance: account.balance,
            required: -m.delta,
          });
        }

        await db.creditLedger.create({
          data: {
            businessId: m.businessId,
            delta: m.delta,
            balanceAfter: next,
            reason: m.reason,
            jobId: m.jobId ?? null,
            actorUserId: m.actorUserId ?? null,
            note: m.note ?? null,
            idempotencyKey: m.idempotencyKey,
          },
        });
        await db.creditAccount.update({
          where: { businessId: m.businessId },
          data: { balance: next, updatedAt: new Date() },
        });

        return { applied: true, balanceAfter: next };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;

      // The failed transaction has rolled back, so this re-read uses a clean connection.
      const existing = await this.txHost.db.creditLedger.findUnique({
        where: { idempotencyKey: m.idempotencyKey },
        select: { balanceAfter: true },
      });
      if (!existing) throw error;
      return { applied: false, balanceAfter: existing.balanceAfter };
    }
  }

  async getBalance(businessId: string, cursor?: string): Promise<CreditBalanceView> {
    if (cursor !== undefined && !/^\d+$/.test(cursor)) {
      throw new BadRequestException({ code: 'INVALID_CURSOR' });
    }

    const db = this.txHost.db;
    const account = await db.creditAccount.findUnique({
      where: { businessId },
      select: { balance: true, billingMode: true, creditLimit: true },
    });
    if (!account) throw new NotFoundException({ code: 'CREDIT_ACCOUNT_NOT_FOUND' });

    const entries = await db.creditLedger.findMany({
      where: {
        businessId,
        ...(cursor === undefined ? {} : { id: { lt: BigInt(cursor) } }),
      },
      orderBy: { id: 'desc' },
      take: 51,
      select: {
        id: true,
        delta: true,
        balanceAfter: true,
        reason: true,
        jobId: true,
        note: true,
        createdAt: true,
      },
    });
    const page = entries.slice(0, 50);

    return CreditBalanceView.parse({
      balance: account.balance,
      billingMode: account.billingMode,
      creditLimit: account.creditLimit,
      entries: page.map((entry) => ({
        id: entry.id.toString(),
        delta: entry.delta,
        balanceAfter: entry.balanceAfter,
        reason: entry.reason,
        jobId: entry.jobId,
        note: entry.note,
        createdAt: entry.createdAt.toISOString(),
      })),
      nextCursor: entries.length > 50 ? page.at(-1)!.id.toString() : null,
    });
  }

  async createTopup(
    businessId: string,
    dto: CreateTopup,
  ): Promise<{ id: string; status: 'PENDING' }> {
    try {
      const request = await this.txHost.db.topupRequest.create({
        data: {
          businessId,
          amountNpr: dto.amountNpr,
          credits: 0,
          method: dto.method,
          reference: dto.reference,
          slipFileId: dto.slipFileId ?? null,
        },
        select: { id: true },
      });
      return { id: request.id, status: 'PENDING' };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({
        code: 'TOPUP_REFERENCE_EXISTS',
        message: 'This deposit reference has already been submitted.',
      });
    }
  }

  async approveTopup(id: string, dto: ApproveTopup, opsUserId: string): Promise<void> {
    await this.txHost.run(async () => {
      const topup = await this.lockTopup(id);
      if (topup.status === 'APPROVED') return;
      if (topup.status !== 'PENDING') {
        throw new ConflictException({ code: 'TOPUP_ALREADY_REVIEWED' });
      }

      await this.apply({
        businessId: topup.business_id,
        delta: dto.credits,
        reason: 'TOPUP',
        actorUserId: opsUserId,
        note: dto.note,
        idempotencyKey: idempotency.topup(topup.id),
      });
      await this.txHost.db.topupRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          credits: dto.credits,
          reviewedBy: opsUserId,
          reviewNote: dto.note ?? null,
          reviewedAt: new Date(),
        },
      });
      await this.notifications.enqueue(topup.phone_e164, 'TOPUP_APPROVED', {
        amountNpr: String(topup.amount_npr),
        credits: String(dto.credits),
        reference: id,
      });
    });
  }

  async rejectTopup(id: string, dto: RejectTopup, opsUserId: string): Promise<void> {
    await this.txHost.run(async () => {
      const topup = await this.lockTopup(id);
      if (topup.status === 'REJECTED') return;
      if (topup.status !== 'PENDING') {
        throw new ConflictException({ code: 'TOPUP_ALREADY_REVIEWED' });
      }

      await this.txHost.db.topupRequest.update({
        where: { id },
        data: {
          status: 'REJECTED',
          reviewedBy: opsUserId,
          reviewNote: dto.reason,
          reviewedAt: new Date(),
        },
      });
      await this.notifications.enqueue(topup.phone_e164, 'TOPUP_REJECTED', {
        amountNpr: String(topup.amount_npr),
        reason: dto.reason,
        reference: id,
      });
    });
  }

  async reconcile(): Promise<ReconciliationDrift[]> {
    return this.txHost.db.$queryRaw<ReconciliationDrift[]>`
      select ca.business_id as "businessId",
             ca.balance,
             coalesce(sum(cl.delta), 0)::bigint as "ledgerBalance"
        from credit_accounts ca
        left join credit_ledger cl on cl.business_id = ca.business_id
       group by ca.business_id, ca.balance
      having ca.balance::bigint <> coalesce(sum(cl.delta), 0)::bigint
       order by ca.business_id`;
  }

  private async lockTopup(id: string): Promise<TopupReviewRow> {
    const [topup] = await this.txHost.db.$queryRaw<TopupReviewRow[]>`
      select tr.id, tr.business_id, tr.amount_npr, tr.credits, tr.status, u.phone_e164
        from topup_requests tr
        join provider_businesses pb on pb.id = tr.business_id
        join users u on u.id = pb.owner_user_id
       where tr.id = ${id}::uuid
       for update of tr`;
    if (!topup) throw new NotFoundException({ code: 'TOPUP_NOT_FOUND' });
    return topup;
  }
}
