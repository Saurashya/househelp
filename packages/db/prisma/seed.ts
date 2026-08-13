import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/** §9.1 ranking weights — in a table so ops can tune without a deploy. */
const WEIGHTS = [
  { key: 'rank.distance', value: '0.35' },
  { key: 'rank.quality', value: '0.30' },
  { key: 'rank.acceptance', value: '0.20' },
  { key: 'rank.load', value: '0.15' },
  { key: 'rank.distance_ceiling_m', value: '8000' },
  { key: 'rank.load_ceiling_jobs', value: '6' },
];

async function main(): Promise<void> {
  for (const w of WEIGHTS) {
    await prisma.rankingWeight.upsert({
      where: { key: w.key },
      create: w,
      update: {},
    });
  }
  console.log(`seeded ${WEIGHTS.length} ranking weights`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
