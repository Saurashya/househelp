/**
 * Nothing in packages/core calls Date.now(). Time is injected so the cascade,
 * the pricing windows and the strike windows are testable without waiting (§4).
 */
export interface Clock {
  now(): Date;
}

export const SystemClock: Clock = {
  now: () => new Date(),
};

export class FixedClock implements Clock {
  constructor(private at: Date) {}
  now(): Date {
    return this.at;
  }
  set(at: Date): void {
    this.at = at;
  }
}

/** Kathmandu is UTC+05:45. Every day-of-week and hour-window decision uses this. */
export const KATHMANDU_TZ = 'Asia/Kathmandu';
