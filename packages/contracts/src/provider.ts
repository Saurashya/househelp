import { z } from 'zod';
import { NepalLat, NepalLng, PaisaString, Uuid } from './primitives';
import { BidStatus, BillingMode, CreditReason, TopupMethod } from './enums';

export const OfferView = z.object({
  attemptId: Uuid,
  jobId: Uuid,
  category: z.string(),
  ward: z.string(),
  landmark: z.string(),
  distanceM: z.number().int(),
  scheduledStart: z.string().datetime(),
  scheduledEnd: z.string().datetime(),
  pricePaisa: PaisaString,
  creditCost: z.number().int(),
  requiresFemaleWorker: z.boolean(),
  /** Server clock. The countdown is computed against this, never the device clock (§21). */
  expiresAt: z.string().datetime(),
});
export type OfferView = z.infer<typeof OfferView>;

export const DeclineOffer = z.object({
  reasonCode: z.string().min(2).max(40),
});
export type DeclineOffer = z.infer<typeof DeclineOffer>;

export const SubmitBid = z.object({
  amountPaisa: PaisaString,
  etaNote: z.string().max(200).optional(),
});
export type SubmitBid = z.infer<typeof SubmitBid>;

/**
 * Blind bidding is a serialisation guarantee, not a UI one (§16, PRD Q-4).
 * `amountPaisa` is present only when `mine` is true. Never widen this.
 */
export const ProviderBidView = z.discriminatedUnion('mine', [
  z.object({ mine: z.literal(true), id: Uuid, amountPaisa: PaisaString, status: BidStatus }),
  z.object({ mine: z.literal(false), id: Uuid, status: BidStatus }),
]);
export type ProviderBidView = z.infer<typeof ProviderBidView>;

export const CheckIn = z.object({
  /** Generated offline; doubles as the server idempotency key (§18). */
  clientId: Uuid,
  occurredAt: z.string().datetime(),
  point: z.object({ lat: NepalLat, lng: NepalLng }),
});
export type CheckIn = z.infer<typeof CheckIn>;

export const CompleteJob = z.object({
  clientId: Uuid,
  beforePhotoIds: z.array(Uuid).min(1), // mandatory for cleaning and repair (§14.3)
  afterPhotoIds: z.array(Uuid).min(1),
});
export type CompleteJob = z.infer<typeof CompleteJob>;

export const CreditLedgerEntryView = z.object({
  id: z.string(),
  delta: z.number().int(),
  balanceAfter: z.number().int(),
  reason: CreditReason,
  jobId: Uuid.nullable(),
  note: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type CreditLedgerEntryView = z.infer<typeof CreditLedgerEntryView>;

export const CreditBalanceView = z.object({
  balance: z.number().int(),
  billingMode: BillingMode,
  creditLimit: z.number().int(),
  entries: z.array(CreditLedgerEntryView),
  nextCursor: z.string().nullable(),
});
export type CreditBalanceView = z.infer<typeof CreditBalanceView>;

export const CreateTopup = z.object({
  amountNpr: z.number().int().positive().max(1_000_000),
  method: TopupMethod,
  reference: z.string().min(3).max(120),
  slipFileId: Uuid.optional(),
});
export type CreateTopup = z.infer<typeof CreateTopup>;
