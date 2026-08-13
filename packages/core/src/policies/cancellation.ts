/**
 * §12. Tiers are matched by "at least this many hours before the slot", most
 * lenient first — the first tier whose threshold the caller still clears wins.
 */
export interface CustomerCancelOutcome {
  readonly strikes: number;
  readonly refundProvider: boolean;
  readonly goodwillCredits: number;
}

export interface ProviderCancelOutcome {
  readonly refund: boolean;
  readonly penalty: number;
  readonly expressSuspendDays: number;
}

const CUSTOMER_POLICY = [
  { minHoursBefore: 12, strikes: 0, refundProvider: true },
  { minHoursBefore: 2, strikes: 1, refundProvider: true },
  { minHoursBefore: 0, strikes: 1, refundProvider: true },
] as const;

const CUSTOMER_NO_SHOW = { strikes: 2, refundProvider: true, goodwillCredits: 5 } as const;

const PROVIDER_POLICY = [
  { minHoursBefore: 12, refund: true, penalty: 0 },
  { minHoursBefore: 2, refund: false, penalty: 0 },
  { minHoursBefore: 0, refund: false, penalty: 10 },
] as const;

const PROVIDER_NO_SHOW = { refund: false, penalty: 25, expressSuspendDays: 7 } as const;

export function customerCancellation(hoursBefore: number): CustomerCancelOutcome {
  const tier = CUSTOMER_POLICY.find((t) => hoursBefore >= t.minHoursBefore) ?? CUSTOMER_POLICY[2];
  return { strikes: tier.strikes, refundProvider: tier.refundProvider, goodwillCredits: 0 };
}

export function providerCancellation(hoursBefore: number): ProviderCancelOutcome {
  const tier = PROVIDER_POLICY.find((t) => hoursBefore >= t.minHoursBefore) ?? PROVIDER_POLICY[2];
  return { refund: tier.refund, penalty: tier.penalty, expressSuspendDays: 0 };
}

export const customerNoShow = (): CustomerCancelOutcome => ({ ...CUSTOMER_NO_SHOW });

export const providerNoShow = (): ProviderCancelOutcome => ({ ...PROVIDER_NO_SHOW });

/** Hours between now and the slot. Negative once the slot has started. */
export const hoursBefore = (scheduledStart: Date, now: Date): number =>
  (scheduledStart.getTime() - now.getTime()) / 3_600_000;

export { CUSTOMER_POLICY, PROVIDER_POLICY, CUSTOMER_NO_SHOW, PROVIDER_NO_SHOW };
