import { z } from 'zod';
import { PaisaString, Uuid } from './primitives';

export const ServiceView = z.object({
  id: Uuid,
  category: z.string(),
  name: z.string(),
  basePricePaisa: PaisaString,
  durationMin: z.number().int().positive(),
  lane: z.enum(['EXPRESS', 'QUOTE', 'BOTH']),
});
export type ServiceView = z.infer<typeof ServiceView>;

export const PriceQuoteRequest = z.object({
  serviceId: Uuid,
  scheduledStart: z.string().datetime(),
});
export type PriceQuoteRequest = z.infer<typeof PriceQuoteRequest>;

/**
 * Frozen onto the job at booking and never recomputed (§11.1).
 * `ruleLabel` is non-null whenever multiplier > 1 — the customer must see the
 * reason string before confirming (§11.2).
 */
export const PriceSnapshot = z.object({
  base: PaisaString,
  multiplier: z.string().regex(/^\d\.\d{2}$/),
  ruleLabel: z.string().nullable(),
  total: PaisaString,
});
export type PriceSnapshot = z.infer<typeof PriceSnapshot>;
