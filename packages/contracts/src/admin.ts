import { z } from 'zod';
import { PaisaString, PhoneE164, Uuid } from './primitives';
import { CreditReason, JobStatus } from './enums';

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

// ─── ops queues (§20, PRD §13) ───────────────────────────────

export const VerificationItem = z.object({
  kind: z.enum(['CUSTOMER', 'BUSINESS']),
  subjectId: Uuid,
  displayName: z.string(),
  phone: PhoneE164,
  idDocFileId: Uuid.nullable(),
  submittedAt: z.string().datetime(),
});
export type VerificationItem = z.infer<typeof VerificationItem>;

export const DecideVerification = z.object({
  approve: z.boolean(),
  reason: z.string().max(500).optional(),
});
export type DecideVerification = z.infer<typeof DecideVerification>;

/** The live job board (PRD §13). Ops needs the stuck ones first, not the newest. */
export const JobBoardItem = z.object({
  jobId: Uuid,
  status: JobStatus,
  category: z.string(),
  ward: z.string(),
  scheduledStart: z.string().datetime(),
  customerName: z.string(),
  businessName: z.string().nullable(),
  workerFirstName: z.string().nullable(),
  pricePaisa: PaisaString,
  minutesInStatus: z.number().int(),
});
export type JobBoardItem = z.infer<typeof JobBoardItem>;

/**
 * §13: leakage signals produce a review queue for a human. Never auto-penalise —
 * the false-positive rate is high and a wrong accusation loses the provider
 * permanently.
 */
export const LeakageItem = z.object({
  signal: z.enum(['SINGLE_JOB_CHURN', 'REPEATED_AWARD_CANCEL', 'CONTACT_SHARE_SUSPECTED']),
  customerId: Uuid.nullable(),
  businessId: Uuid.nullable(),
  jobId: Uuid.nullable(),
  detail: z.string(),
  occurrences: z.number().int(),
  lastSeenAt: z.string().datetime(),
});
export type LeakageItem = z.infer<typeof LeakageItem>;

export const NoShowItem = z.object({
  jobId: Uuid,
  status: JobStatus,
  scheduledStart: z.string().datetime(),
  minutesLate: z.number().int(),
  customerName: z.string(),
  businessName: z.string().nullable(),
});
export type NoShowItem = z.infer<typeof NoShowItem>;

/** §12: no credits move on a no-show until a human confirms which side failed. */
export const ConfirmNoShow = z.object({
  side: z.enum(['CUSTOMER', 'PROVIDER']),
  note: z.string().min(3).max(500),
});
export type ConfirmNoShow = z.infer<typeof ConfirmNoShow>;

export const SetBusinessStatus = z.object({
  status: z.enum(['PENDING', 'ACTIVE', 'WARNED', 'EXPRESS_SUSPENDED', 'SUSPENDED']),
  expressSuspendDays: z.number().int().min(0).max(365).default(0),
  reason: z.string().min(3).max(500),
});
export type SetBusinessStatus = z.infer<typeof SetBusinessStatus>;

export const UpsertService = z.object({
  category: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  basePricePaisa: PaisaString,
  durationMin: z.number().int().min(15).max(1440),
  lane: z.enum(['EXPRESS', 'QUOTE', 'BOTH']),
  active: z.boolean().default(true),
});
export type UpsertService = z.infer<typeof UpsertService>;

/** PRD §5.1 caps surge at 1.5× and requires the reason to be shown, not hidden. */
export const UpsertPriceRule = z
  .object({
    serviceId: Uuid.nullable().default(null),
    label: z.string().min(3).max(120),
    multiplier: z
      .string()
      .regex(/^\d\.\d{2}$/, 'expected a 2-decimal multiplier such as 1.50')
      .refine((m) => Number(m) >= 1 && Number(m) <= 1.5, 'surge is capped at 1.50 (PRD §5.1)'),
    activeFrom: z.string().datetime(),
    activeTo: z.string().datetime().nullable().default(null),
    dowMask: z.number().int().min(0).max(127).default(127),
    hourStart: z.number().int().min(0).max(23).default(0),
    hourEnd: z.number().int().min(1).max(24).default(24),
    priority: z.number().int().min(0).max(1000).default(0),
  })
  .refine((r) => r.activeTo === null || r.activeTo > r.activeFrom, {
    message: 'activeTo must be after activeFrom',
    path: ['activeTo'],
  });
export type UpsertPriceRule = z.infer<typeof UpsertPriceRule>;

export const UpsertSmsTemplate = z.object({
  key: z.string().min(2).max(40),
  /** §19: over 160 GSM-7 characters silently becomes two paid segments. */
  body: z.string().min(3).max(160),
});
export type UpsertSmsTemplate = z.infer<typeof UpsertSmsTemplate>;
