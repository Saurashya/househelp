import { z } from 'zod';

export const Uuid = z.string().uuid();

/** +9779XXXXXXXX — Nepali mobile in E.164. */
export const PhoneE164 = z.string().regex(/^\+9779[678]\d{8}$/, 'expected +9779XXXXXXXX');

/**
 * Money crosses the wire as a decimal string of paisa, never a JS number.
 * `bigint` does not survive JSON, and a float loses paisa above 2^53 (§6 money rule).
 */
export const PaisaString = z.string().regex(/^-?\d+$/, 'expected an integer paisa string');
export type PaisaString = z.infer<typeof PaisaString>;

export const toPaisaString = (v: bigint): PaisaString => v.toString();
export const fromPaisaString = (v: PaisaString): bigint => BigInt(v);

/** Nepal bounds — a cheap sanity guard against a swapped lat/lng or a default 0,0. */
export const NepalLat = z.number().min(26).max(31);
export const NepalLng = z.number().min(80).max(89);

export const Address = z.object({
  lat: NepalLat,
  lng: NepalLng,
  landmark: z.string().min(3).max(200),
  ward: z.string().min(1).max(10),
});
export type Address = z.infer<typeof Address>;

export const Pagination = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type Pagination = z.infer<typeof Pagination>;
