import { z } from 'zod';
import { PaisaString, Uuid } from './primitives';
import { BidStatus } from './enums';

/** The quote-lane feed a provider browses. No customer contact details (PRD Q-3). */
export const LeadView = z.object({
  jobId: Uuid,
  category: z.string(),
  description: z.string(),
  ward: z.string(),
  landmark: z.string(),
  distanceM: z.number().int(),
  scheduledStart: z.string().datetime(),
  requiresFemaleWorker: z.boolean(),
  photoIds: z.array(Uuid),
  bidCount: z.number().int(),
  biddingClosesAt: z.string().datetime().nullable(),
  /** Present only when this provider has already bid — their own amount, never another's. */
  myBid: z.object({ id: Uuid, amountPaisa: PaisaString, status: BidStatus }).nullable(),
});
export type LeadView = z.infer<typeof LeadView>;

/**
 * What the customer sees when comparing bids: amount, who, and how good they are —
 * but no phone number and no email, because contact details before award are the
 * whole disintermediation problem (PRD §9 layer 1).
 */
export const CustomerBidView = z.object({
  id: Uuid,
  businessId: Uuid,
  businessName: z.string(),
  amountPaisa: PaisaString,
  etaNote: z.string().nullable(),
  status: BidStatus,
  wouldRebookPct: z.number().int().nullable(),
  jobsCompleted: z.number().int(),
  createdAt: z.string().datetime(),
});
export type CustomerBidView = z.infer<typeof CustomerBidView>;

export const AwardBid = z.object({ bidId: Uuid });
export type AwardBid = z.infer<typeof AwardBid>;
