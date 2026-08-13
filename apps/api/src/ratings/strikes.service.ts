import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { activeStrikeWeight, privilegeForWeight, STRIKE_WINDOW_DAYS } from '@househelp/core';
import type { BookingPrivilege } from '@househelp/contracts';

export interface IssueStrike {
  subjectType: 'CUSTOMER' | 'BUSINESS';
  subjectId: string;
  weight: number;
  reasonCode: string;
  jobId?: string;
}

interface StrikeRow {
  weight: number;
  created_at: Date;
}

/**
 * §12. The penalty currency is access, not money — a strike moves nothing in the
 * ledger, it moves `customer_profiles.booking_privilege`. Weights decay out of the
 * window rather than being deleted, so the history stays auditable.
 */
@Injectable()
export class StrikesService {
  constructor(private readonly txHost: TransactionHost) {}

  async issueStrike(input: IssueStrike): Promise<BookingPrivilege | null> {
    return this.txHost.run(async () => {
      await this.txHost.db.strike.create({
        data: {
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          weight: input.weight,
          reasonCode: input.reasonCode,
          jobId: input.jobId ?? null,
        },
      });
      // Recomputing here rather than at the call site: a strike that does not move
      // the privilege is a strike that did nothing.
      return input.subjectType === 'CUSTOMER'
        ? this.recomputeCustomerPrivilege(input.subjectId)
        : null;
    });
  }

  /** Writes `customer_profiles.booking_privilege`: 3 weight → QUOTE_ONLY, 5 → SUSPENDED. */
  async recomputeCustomerPrivilege(customerId: string): Promise<BookingPrivilege> {
    const rows = await this.txHost.db.$queryRaw<StrikeRow[]>`
      select weight, created_at
        from strikes
       where subject_type = 'CUSTOMER'
         and subject_id = ${customerId}::uuid
         and created_at > now() - make_interval(days => ${STRIKE_WINDOW_DAYS})`;

    const privilege = privilegeForWeight(
      activeStrikeWeight(
        rows.map((r) => ({ weight: r.weight, createdAt: r.created_at })),
        new Date(),
      ),
    );

    await this.txHost.db.$executeRaw`
      update customer_profiles
         set booking_privilege = ${privilege}
       where user_id = ${customerId}::uuid`;
    return privilege;
  }
}
