import { z } from 'zod';
import { Address, NepalLat, NepalLng, PhoneE164, Uuid } from './primitives';

export const SaveAddress = Address.extend({
  label: z.string().min(1).max(40),
});
export type SaveAddress = z.infer<typeof SaveAddress>;

export const SavedAddressView = SaveAddress.extend({ id: Uuid });
export type SavedAddressView = z.infer<typeof SavedAddressView>;

/** PRD §10.1: verification is a precondition of the first booking, not of signup. */
export const SubmitIdDocument = z.object({ fileId: Uuid });
export type SubmitIdDocument = z.infer<typeof SubmitIdDocument>;

export const CustomerProfileView = z.object({
  userId: Uuid,
  displayName: z.string(),
  phone: PhoneE164,
  verified: z.boolean(),
  bookingPrivilege: z.enum(['FULL', 'QUOTE_ONLY', 'SUSPENDED']),
  activeStrikeWeight: z.number().int(),
});
export type CustomerProfileView = z.infer<typeof CustomerProfileView>;

/**
 * PRD §9 layer 2 — the retention mechanic that actually beats leakage. A locked
 * price is the point: it must not be re-quoted at surge on each occurrence.
 */
export const CreateSubscription = z.object({
  serviceId: Uuid,
  cadence: z.enum(['WEEKLY', 'BIWEEKLY']),
  /** Local Kathmandu weekday (0=Sunday) and time, so the slot survives DST-free arithmetic. */
  weekday: z.number().int().min(0).max(6),
  startAtLocal: z.string().regex(/^\d{2}:\d{2}$/, 'expected HH:mm'),
  address: Address,
  requiresFemaleWorker: z.boolean().default(false),
});
export type CreateSubscription = z.infer<typeof CreateSubscription>;

export const SubscriptionView = z.object({
  id: Uuid,
  serviceId: Uuid,
  serviceName: z.string(),
  cadence: z.enum(['WEEKLY', 'BIWEEKLY']),
  weekday: z.number().int(),
  startAtLocal: z.string(),
  lockedPricePaisa: z.string(),
  active: z.boolean(),
  nextRunAt: z.string().datetime().nullable(),
});
export type SubscriptionView = z.infer<typeof SubscriptionView>;

/** One tap, same provider, same slot next week (PRD §9 layer 2). */
export const RebookJob = z.object({
  scheduledStart: z.string().datetime(),
});
export type RebookJob = z.infer<typeof RebookJob>;

/**
 * PRD §10.2. Do not ship this without ops watching it — an SOS button nobody
 * answers is worse than no button.
 */
export const RaiseSos = z.object({
  jobId: Uuid.optional(),
  point: z.object({ lat: NepalLat, lng: NepalLng }).optional(),
  note: z.string().max(500).optional(),
});
export type RaiseSos = z.infer<typeof RaiseSos>;

export const SosAlertView = z.object({
  id: Uuid,
  jobId: Uuid.nullable(),
  raisedByUserId: Uuid,
  raisedByName: z.string(),
  raisedByPhone: PhoneE164,
  note: z.string().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'CLOSED']),
  createdAt: z.string().datetime(),
});
export type SosAlertView = z.infer<typeof SosAlertView>;
