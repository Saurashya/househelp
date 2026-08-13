import type { BookingPrivilege } from '@househelp/contracts';

/** Strikes older than this stop counting — the penalty decays (§12). */
export const STRIKE_WINDOW_DAYS = 60;

export interface Strike {
  readonly weight: number;
  readonly createdAt: Date;
}

/**
 * QUOTE_ONLY is the right shape of penalty in a market this small: it removes the
 * privilege of being handed a worker instantly without cutting the customer off.
 */
export function privilegeForWeight(weight: number): BookingPrivilege {
  if (weight >= 5) return 'SUSPENDED';
  if (weight >= 3) return 'QUOTE_ONLY';
  return 'FULL';
}

export function activeStrikeWeight(strikes: readonly Strike[], now: Date): number {
  const cutoff = now.getTime() - STRIKE_WINDOW_DAYS * 86_400_000;
  return strikes
    .filter((s) => s.createdAt.getTime() > cutoff)
    .reduce((sum, s) => sum + s.weight, 0);
}

export const privilegeFor = (strikes: readonly Strike[], now: Date): BookingPrivilege =>
  privilegeForWeight(activeStrikeWeight(strikes, now));
