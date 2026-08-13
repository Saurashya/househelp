/**
 * Value-banded credit cost (PRD §7.2). The band is snapshotted onto the job at
 * charge time — a later band change must never retroactively alter a charged job.
 */
const BANDS: ReadonlyArray<{ maxPaisa: bigint | null; credits: number }> = [
  { maxPaisa: 200_000n, credits: 5 }, // < Rs 2,000
  { maxPaisa: 500_000n, credits: 10 }, // Rs 2,000–5,000
  { maxPaisa: 1_500_000n, credits: 25 }, // Rs 5,000–15,000
  { maxPaisa: null, credits: 50 }, // Rs 15,000+
];

export function creditCostFor(pricePaisa: bigint): number {
  const band = BANDS.find((b) => b.maxPaisa === null || pricePaisa < b.maxPaisa);
  return band!.credits;
}

export { BANDS };
