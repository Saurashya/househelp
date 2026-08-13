import { KATHMANDU_TZ } from '../clock';

/** A surge rule as it lives in `price_rules`, with money-safe types. */
export interface PriceRule {
  readonly id: string;
  /** null = applies to every service. */
  readonly serviceId: string | null;
  /** Shown to the customer, e.g. "Festival demand +50%". */
  readonly label: string;
  /** Decimal(4,2) as a string — never a float. "1.50". */
  readonly multiplier: string;
  readonly activeFrom: Date;
  readonly activeTo: Date | null;
  /** Bitmask, bit 0 = Monday … bit 6 = Sunday. 127 = every day. */
  readonly dowMask: number;
  readonly hourStart: number;
  readonly hourEnd: number;
  readonly priority: number;
}

export interface PricedService {
  readonly id: string;
  readonly basePricePaisa: bigint;
}

export interface PriceSnapshot {
  readonly base: bigint;
  readonly multiplier: string;
  readonly ruleLabel: string | null;
  readonly total: bigint;
}

/** PRD §5.1 hard cap. The DB check constraint enforces the same ceiling. */
const MAX_MULTIPLIER_X100 = 150n;
const NO_SURGE = '1.00';

/** "1.50" → 150n. Parsed as text so a paisa total never touches a float. */
function toHundredths(multiplier: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(multiplier.trim());
  if (!m) throw new Error(`invalid multiplier: ${multiplier}`);
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? '').padEnd(2, '0'));
  return whole * 100n + frac;
}

const fromHundredths = (x100: bigint): string =>
  `${x100 / 100n}.${(x100 % 100n).toString().padStart(2, '0')}`;

/**
 * Kathmandu is UTC+05:45, and the 45-minute offset breaks naive date handling.
 * Intl is the only thing here that knows the offset — read the wall-clock parts
 * through it rather than shifting a Date (§11.3).
 */
const KTM_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: KATHMANDU_TZ,
  weekday: 'short',
  hour: '2-digit',
  hour12: false,
});

const DOW_BIT: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

export function kathmanduParts(at: Date): { dowBit: number; hour: number } {
  const parts = KTM_PARTS.formatToParts(at);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  return { dowBit: DOW_BIT[weekday] ?? 0, hour };
}

const withinRange = (r: PriceRule, at: Date): boolean =>
  at >= r.activeFrom && (r.activeTo === null || at < r.activeTo);

const dowMatches = (mask: number, dowBit: number): boolean => (mask & (1 << dowBit)) !== 0;

const hourMatches = (r: PriceRule, hour: number): boolean =>
  hour >= r.hourStart && hour < r.hourEnd;

export function applicableRules(service: PricedService, at: Date, rules: PriceRule[]): PriceRule[] {
  const { dowBit, hour } = kathmanduParts(at);
  return rules
    .filter((r) => withinRange(r, at) && dowMatches(r.dowMask, dowBit) && hourMatches(r, hour))
    .filter((r) => r.serviceId === null || r.serviceId === service.id)
    .sort((a, b) => b.priority - a.priority);
}

/**
 * The result is snapshotted onto the job at booking and never recomputed — if ops
 * edits a rule tomorrow, yesterday's jobs, invoices and credit bands must not move
 * (§11.1).
 */
export function resolvePrice(
  service: PricedService,
  at: Date,
  rules: PriceRule[],
): PriceSnapshot {
  const rule = applicableRules(service, at, rules)[0];
  const raw = rule ? toHundredths(rule.multiplier) : 100n;
  const x100 = raw > MAX_MULTIPLIER_X100 ? MAX_MULTIPLIER_X100 : raw;

  // Round half-up in integer paisa. No floats anywhere on this path.
  const total = (service.basePricePaisa * x100 + 50n) / 100n;
  const surging = x100 > 100n;

  return {
    base: service.basePricePaisa,
    multiplier: surging ? fromHundredths(x100) : NO_SURGE,
    // The customer must see the reason before confirming (§11.2).
    ruleLabel: surging && rule ? rule.label : null,
    total,
  };
}
