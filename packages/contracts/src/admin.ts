import { z } from 'zod';
import { Uuid } from './primitives';
import { CreditReason } from './enums';

/**
 * Every adjustment writes through CreditsService.apply() like any other mutation
 * and requires a reason code (§20). There is no other write path to money.
 */
export const AdjustCredits = z.object({
  businessId: Uuid,
  delta: z.number().int().refine((d) => d !== 0, 'delta must be non-zero'),
  reasonCode: CreditReason,
  note: z.string().min(3).max(500),
});
export type AdjustCredits = z.infer<typeof AdjustCredits>;

export const ApproveTopup = z.object({
  credits: z.number().int().positive(),
  note: z.string().max(500).optional(),
});
export type ApproveTopup = z.infer<typeof ApproveTopup>;

export const RejectTopup = z.object({
  reason: z.string().min(3).max(500),
});
export type RejectTopup = z.infer<typeof RejectTopup>;

export const ReassignJob = z.object({
  businessId: Uuid,
  reasonCode: z.string().min(2).max(40),
});
export type ReassignJob = z.infer<typeof ReassignJob>;

export const ResolveDispute = z.object({
  outcome: z.enum(['UPHELD_CUSTOMER', 'UPHELD_PROVIDER', 'SPLIT', 'NO_ACTION']),
  note: z.string().min(3).max(2000),
  creditMovements: z
    .array(
      z.object({
        businessId: Uuid,
        delta: z.number().int(),
        reasonCode: CreditReason,
      }),
    )
    .max(10)
    .default([]),
});
export type ResolveDispute = z.infer<typeof ResolveDispute>;
