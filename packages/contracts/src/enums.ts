import { z } from 'zod';

/** Defined once here; packages/core imports them. The dependency runs core → contracts. */

export const UserRole = z.enum(['CUSTOMER', 'PROVIDER_ADMIN', 'OPS', 'SUPERADMIN']);
export type UserRole = z.infer<typeof UserRole>;

export const JobLane = z.enum(['EXPRESS', 'QUOTE']);
export type JobLane = z.infer<typeof JobLane>;

export const JobStatus = z.enum([
  'DRAFT',
  'REQUESTED',
  'ASSIGNING',
  'ASSIGNED',
  'EN_ROUTE',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'DISPUTED',
  'ASSIGNMENT_FAILED',
  'POSTED',
  'BIDDING',
  'AWARDED',
  'EXPIRED',
  'CANCELLED_BY_CUSTOMER',
  'CANCELLED_BY_PROVIDER',
  'NO_SHOW_CUSTOMER',
  'NO_SHOW_PROVIDER',
]);
export type JobStatus = z.infer<typeof JobStatus>;

export const ActorType = z.enum(['CUSTOMER', 'PROVIDER', 'OPS', 'SYSTEM']);
export type ActorType = z.infer<typeof ActorType>;

/** §8 ledger reasons. Adding one means adding an idempotency-key convention too. */
export const CreditReason = z.enum([
  'SIGNUP_GRANT',
  'TOPUP',
  'JOB_CHARGE',
  'REFUND_NO_SHOW',
  'REFUND_FAKE_JOB',
  'PENALTY_LATE_CANCEL',
  'PENALTY_NO_SHOW',
  'PENALTY_LEAKAGE',
  'ADMIN_ADJUST',
  'GRANT_EXPIRY',
]);
export type CreditReason = z.infer<typeof CreditReason>;

export const BillingMode = z.enum(['PREPAID', 'POSTPAID']);
export type BillingMode = z.infer<typeof BillingMode>;

export const BookingPrivilege = z.enum(['FULL', 'QUOTE_ONLY', 'SUSPENDED']);
export type BookingPrivilege = z.infer<typeof BookingPrivilege>;

export const FileKind = z.enum([
  'ID_DOC',
  'WORKER_PHOTO',
  'JOB_BEFORE',
  'JOB_AFTER',
  'TOPUP_SLIP',
]);
export type FileKind = z.infer<typeof FileKind>;

export const RatingDirection = z.enum(['C2P', 'P2C']);
export type RatingDirection = z.infer<typeof RatingDirection>;

export const AttemptStatus = z.enum([
  'QUEUED',
  'OFFERED',
  'ACCEPTED',
  'DECLINED',
  'EXPIRED',
  'VOID',
]);
export type AttemptStatus = z.infer<typeof AttemptStatus>;

export const BidStatus = z.enum(['ACTIVE', 'WON', 'LOST', 'WITHDRAWN']);
export type BidStatus = z.infer<typeof BidStatus>;

export const TopupMethod = z.enum(['BANK', 'ESEWA_MANUAL']);
export type TopupMethod = z.infer<typeof TopupMethod>;
