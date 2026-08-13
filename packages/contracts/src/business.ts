import { z } from 'zod';
import { NepalLat, NepalLng, PhoneE164, Uuid } from './primitives';

/**
 * PRD §10.4 is a hard product rule: a full surname signals caste in Nepal, so the
 * platform stores and displays an initial only. There is deliberately no
 * `lastName` field anywhere in these contracts, and no caste field of any kind —
 * not collected, not inferred, not free-text.
 */
export const WorkerGender = z.enum(['F', 'M', 'OTHER']);
export type WorkerGender = z.infer<typeof WorkerGender>;

export const RegisterBusiness = z.object({
  legalName: z.string().min(3).max(200),
  pan: z.string().regex(/^\d{9}$/, 'PAN is 9 digits'),
  basePoint: z.object({ lat: NepalLat, lng: NepalLng }),
  serviceRadiusM: z.number().int().min(500).max(30_000).default(8_000),
  serviceIds: z.array(Uuid).min(1).max(50),
});
export type RegisterBusiness = z.infer<typeof RegisterBusiness>;

export const BusinessView = z.object({
  id: Uuid,
  legalName: z.string(),
  status: z.enum(['PENDING', 'ACTIVE', 'WARNED', 'EXPRESS_SUSPENDED', 'SUSPENDED']),
  serviceRadiusM: z.number().int(),
  expressSuspendedUntil: z.string().datetime().nullable(),
  serviceIds: z.array(Uuid),
  /** PRD §12: the public metric is "% would rebook", never the internal composite. */
  wouldRebookPct: z.number().int().nullable(),
  jobsCompleted: z.number().int(),
  createdAt: z.string().datetime(),
});
export type BusinessView = z.infer<typeof BusinessView>;

export const UpsertWorker = z.object({
  firstName: z.string().min(1).max(80),
  lastInitial: z.string().length(1),
  gender: WorkerGender.optional(),
  photoFileId: Uuid.optional(),
  /** Encrypted at rest, never returned by any endpoint (§14.2). */
  idNumber: z.string().min(4).max(40).optional(),
  active: z.boolean().default(true),
});
export type UpsertWorker = z.infer<typeof UpsertWorker>;

export const WorkerView = z.object({
  id: Uuid,
  firstName: z.string(),
  lastInitial: z.string().length(1),
  gender: WorkerGender.nullable(),
  photoUrl: z.string().nullable(),
  active: z.boolean(),
  /** True once an ID number is on file. The number itself never leaves the server. */
  idOnFile: z.boolean(),
});
export type WorkerView = z.infer<typeof WorkerView>;

/** The "who's coming" card the customer sees before arrival (PRD §10.2). */
export const AssignedWorkerCard = z.object({
  firstName: z.string(),
  lastInitial: z.string().length(1),
  photoUrl: z.string().nullable(),
  businessName: z.string(),
  supportPhone: PhoneE164.nullable(),
});
export type AssignedWorkerCard = z.infer<typeof AssignedWorkerCard>;

export const AssignWorker = z.object({ workerId: Uuid });
export type AssignWorker = z.infer<typeof AssignWorker>;
