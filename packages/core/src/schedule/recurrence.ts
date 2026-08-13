import { KATHMANDU_TZ } from '../clock';

/**
 * Asia/Kathmandu is UTC+05:45 and has never observed DST, so recurrence arithmetic
 * is a fixed offset — but it is still an offset. Computing a weekly slot in the
 * server's local timezone is how a subscription silently drifts by a day the first
 * time the box is not on Nepal time.
 */
const KTM = new Intl.DateTimeFormat('en-GB', {
  timeZone: KATHMANDU_TZ,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 0 = Sunday, matching the `weekday` column and the CreateSubscription contract. */
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const MINUTES_PER_DAY = 1_440;

export interface KathmanduLocalParts {
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
}

export function kathmanduLocalParts(at: Date): KathmanduLocalParts {
  const parts = KTM.formatToParts(at);
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '0';

  return {
    weekday: DOW[pick('weekday')] ?? 0,
    hour: Number(pick('hour')),
    minute: Number(pick('minute')),
  };
}

/**
 * The next Kathmandu-local `weekday` at `HH:mm`, as a UTC instant. Today at exactly
 * the slot time counts as already gone — a subscription created at 09:00 for 09:00
 * means next week, not a booking zero seconds from now.
 */
export function nextOccurrence(weekday: number, startAtLocal: string, now: Date): Date {
  const local = kathmanduLocalParts(now);
  const [hh = 0, mm = 0] = startAtLocal.split(':').map(Number);

  const nowMinutes = local.hour * 60 + local.minute;
  const targetMinutes = hh * 60 + mm;

  let dayDelta = (weekday - local.weekday + 7) % 7;
  if (dayDelta === 0 && targetMinutes <= nowMinutes) dayDelta = 7;

  const deltaMinutes = dayDelta * MINUTES_PER_DAY + (targetMinutes - nowMinutes);
  return new Date(now.getTime() + deltaMinutes * 60_000);
}

/** The occurrence after this one. Cadence is the only thing that varies. */
export function advance(from: Date, cadence: 'WEEKLY' | 'BIWEEKLY'): Date {
  const weeks = cadence === 'WEEKLY' ? 1 : 2;
  return new Date(from.getTime() + weeks * 7 * MINUTES_PER_DAY * 60_000);
}
