import { z } from 'zod';
import { Address, PaisaString, Uuid } from './primitives';
import { JobLane, JobStatus, RatingDirection } from './enums';
import { PriceSnapshot } from './catalogue';

export const CreateExpressJob = z.object({
  serviceId: Uuid,
  scheduledStart: z.string().datetime(),
  address: Address,
  requiresFemaleWorker: z.boolean().default(false),
});
export type CreateExpressJob = z.infer<typeof CreateExpressJob>;

export const CreateQuoteJob = z.object({
  serviceId: Uuid.optional(),
  category: z.string().min(2).max(40),
  description: z.string().min(10).max(2000),
  scheduledStart: z.string().datetime(),
  address: Address,
  requiresFemaleWorker: z.boolean().default(false),
});
export type CreateQuoteJob = z.infer<typeof CreateQuoteJob>;

/** What a customer sees. Note there is no worker surname and no internal score. */
export const JobView = z.object({
  id: Uuid,
  lane: JobLane,
  status: JobStatus,
  category: z.string(),
  landmark: z.string(),
  ward: z.string(),
  scheduledStart: z.string().datetime(),
  scheduledEnd: z.string().datetime(),
  priceSnapshot: PriceSnapshot,
  agreedPricePaisa: PaisaString.nullable(),
  assignedWorker: z
    .object({
      firstName: z.string(),
      lastInitial: z.string().length(1),
      photoUrl: z.string().nullable(),
    })
    .nullable(),
  biddingClosesAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type JobView = z.infer<typeof JobView>;

export const CancelJob = z.object({
  reason: z.string().min(3).max(500),
});
export type CancelJob = z.infer<typeof CancelJob>;

export const SubmitRating = z
  .object({
    stars: z.number().int().min(1).max(5),
    onTime: z.boolean(),
    asDescribed: z.boolean(),
    wouldRebook: z.boolean(),
    reasonCode: z.string().min(2).max(40).optional(),
    comment: z.string().max(1000).optional(),
  })
  // §13: structured answers are the signal, and a poor rating must say why.
  .refine((r) => r.stars > 3 || !!r.reasonCode, {
    message: 'reasonCode is required when stars <= 3',
    path: ['reasonCode'],
  });
export type SubmitRating = z.infer<typeof SubmitRating>;

export const RaiseDispute = z.object({
  reasonCode: z.string().min(2).max(40),
  description: z.string().min(10).max(2000),
  photoIds: z.array(Uuid).max(10).default([]),
});
export type RaiseDispute = z.infer<typeof RaiseDispute>;

export const RatingView = z.object({
  direction: RatingDirection,
  stars: z.number().int(),
  wouldRebook: z.boolean().nullable(),
  comment: z.string().nullable(),
  visibleAt: z.string().datetime().nullable(),
});
export type RatingView = z.infer<typeof RatingView>;

/** SSE frame for GET /jobs/:id/stream (§17). */
export const JobStatusEvent = z.object({
  type: z.literal('status'),
  jobId: Uuid,
  status: JobStatus,
  at: z.string().datetime(),
});
export type JobStatusEvent = z.infer<typeof JobStatusEvent>;
