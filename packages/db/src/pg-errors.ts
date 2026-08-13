import { Prisma } from '@prisma/client';

/**
 * Prisma maps only a handful of Postgres SQLSTATEs to known error codes: 23505
 * becomes P2002, but 23P01 (exclusion violation) is NOT mapped and arrives as a
 * PrismaClientUnknownRequestError — or, from $queryRaw, a P2010 carrying the
 * driver error (TRD §9.4).
 *
 * The message regex is a fallback and it is load-bearing. It is pinned by a test
 * that provokes a real 23P01 against a real Postgres; a Prisma upgrade that
 * reshapes the error object must fail CI, not silently turn a caught
 * double-booking into a 500.
 */
const sqlState = (e: unknown): string | undefined => {
  const err = e as {
    meta?: { code?: string; driver_adapter_error?: { cause?: { code?: string } } };
    message?: string;
  };
  return (
    err?.meta?.code ??
    err?.meta?.driver_adapter_error?.cause?.code ??
    /\b(\d{2}[0-9A-Z]{3})\b/.exec(err?.message ?? '')?.[1]
  );
};

/** 23P01 — the no_worker_overlap exclusion constraint fired (§9.4). */
export const isExclusionViolation = (e: unknown): boolean => sqlState(e) === '23P01';

/** 23505 — a unique index rejected the write (e.g. a duplicate idempotency key). */
export const isUniqueViolation = (e: unknown): boolean =>
  (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') ||
  sqlState(e) === '23505';

/** 23514 — a check constraint or an append-only trigger rejected the write. */
export const isCheckViolation = (e: unknown): boolean => sqlState(e) === '23514';

export { sqlState };
