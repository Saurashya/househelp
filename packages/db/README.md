# @househelp/db

Prisma schema, migrations, and the two providers every other module depends on:
`PrismaService` and `TransactionHost`.

## Rules

**Never run `prisma db push`.** Not in prod, not in staging, not locally. It skips
migration history and silently drops the hand-written constraints below — including
`no_worker_overlap`, the thing that makes double-booking impossible.

**Never inject `PrismaService`.** Only `TransactionHost` may. Everything else uses
`this.txHost.db`, because a raw query issued on the root client inside a transaction
runs on a different pooled connection, and your `FOR UPDATE` then locks nothing
(TRD §7).

**Never use `$queryRawUnsafe`.** All raw SQL is tagged-template `$queryRaw` with
`${}` parameters. Lint enforces it.

## Adding a migration Prisma cannot generate

PostGIS columns, exclusion constraints, partial/GiST indexes, check constraints and
triggers are invisible to the DSL. They live only in migration SQL:

```bash
pnpm --filter @househelp/db exec prisma migrate dev --create-only -n add_something
# hand-write the raw SQL into the generated migration.sql
pnpm --filter @househelp/db exec prisma migrate dev      # apply + regenerate client
```

`prisma/migrations/20260812000100_constraints_indexes_triggers/migration.sql` is
where the existing hand-written DDL lives. Add to it rather than scattering.

## Drift gate

```bash
SHADOW_DATABASE_URL=postgresql://... pnpm --filter @househelp/db run drift
```

Must report no difference between `schema.prisma` and the migration history. A model
edited without a migration fails the build — this is the single most important guard
in this setup, because Prisma will happily let the two diverge.

Note what the gate does *not* cover: check constraints, GiST/exclusion constraints
and triggers are not part of the datamodel, so drift will never flag them. They are
covered by integration tests instead (§23: the exclusion-constraint and
`isExclusionViolation` tests).

## Layout

```
prisma/schema.prisma                             models; PostGIS cols are Unsupported()
prisma/migrations/…_init                         baseline tables, indexes, FKs
prisma/migrations/…_constraints_indexes_triggers  everything the DSL can't express
prisma/seed.ts                                    §9.1 ranking weights
src/prisma.service.ts                             root client
src/transaction-host.ts                           AsyncLocalStorage transaction join
src/pg-errors.ts                                  23P01 / 23505 / 23514 classification
```
