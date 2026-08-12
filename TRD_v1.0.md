# Technical Requirements Document — v1.0

**Companion to:** PRD v0.1
**Supersedes:** TRD v0.1 and TRD Addendum v0.2 (merged here; discard both)
**Scope:** Phase 1 — Kathmandu + Lalitpur, cleaning category, Express lane primary
**Hard constraints:** No real payment integration. No external data storage services.
**Architecture:** Next.js frontend + NestJS API + NestJS worker, self-hosted Postgres
**Status:** Draft for engineering review

---

## Table of contents

1. Constraints and what they force
2. Architecture overview
3. Stack
4. Repository and shared contracts
5. Domain model — job state machine
6. Database schema
7. Transactions
8. Credit ledger
9. Express assignment cascade
10. Quote lane
11. Pricing and surge
12. Cancellation, strikes, no-show
13. Ratings, disputes, quality, leakage
14. Files, PII, security
15. Authentication
16. Validation and serialisation
17. Realtime
18. Offline provider check-in
19. Notifications
20. API surface
21. Next.js layer
22. Deployment
23. Testing
24. Build order
25. Risks

---

## 1. Constraints and what they force

"No external data storage services" rules out S3, Cloudinary, Firebase, Supabase, managed Postgres, and managed Redis. That is a defensible Phase 1 choice — it removes vendor accounts, foreign-card billing, and data-residency questions while you validate the model. But it moves four responsibilities onto you that a managed service would otherwise absorb:

| Normally | Phase 1 substitute | What you now own |
|---|---|---|
| S3 / Cloudinary | Local filesystem + authenticated stream route | Backups, disk encryption, access control |
| Managed Postgres | Self-hosted Postgres in Docker | PITR, replication, upgrades, tuning |
| Managed Redis | `pg-boss` (Postgres-backed queue) | Queue durability is now a DB concern |
| Stripe / eSewa | Manual credit ledger, admin-adjusted | Reconciliation is a human process |
| Google Maps | MapLibre GL + OSM tiles | Tile availability, no geocoding |

The one that will bite you is **ID document storage**. You are about to hold citizenship-card images for every customer on a single VPS disk. §14 specifies encryption-at-rest and an authenticated access path — treat those as non-negotiable. A leak of citizenship cards is a business-ending event in a market this small.

---

## 2. Architecture overview

```
                          ┌─────────── Caddy (TLS) ───────────┐
                          │                                   │
              app.domain.com                          api.domain.com
                          │                                   │
                   ┌──────▼──────┐                     ┌──────▼──────┐
                   │  Next.js 15 │───internal fetch───▶│  NestJS API │
                   │  (rendering │   http://api:3001   │  (all rules)│
                   │   + BFF)    │                     └──────┬──────┘
                   └─────────────┘                            │
                                                       ┌──────▼──────┐
                                     pg-boss queue ───▶│ NestJS      │
                                                       │ worker      │
                                                       └──────┬──────┘
                                                              │
                                                  ┌───────────▼───────────┐
                                                  │ PostgreSQL 16 + PostGIS│
                                                  │ (data + queue + files  │
                                                  │  metadata)             │
                                                  └────────────────────────┘
                                                       storage volume
                                                       (encrypted files)
```

**Why the split.** PRD Phase 3 ships a native Android app. A Next.js route-handler API is awkward to consume from a mobile client — no OpenAPI story, session assumptions baked into cookies, no clean versioning. A standalone NestJS API gives you a real contract now instead of an extraction project later. Nest's DI also makes the credit ledger and assignment cascade genuinely unit-testable with fake adapters, and the worker reuses the same providers rather than duplicating them.

**What it costs.** Two deployables, CORS and cookie-domain configuration, a token flow instead of a single session, and a network hop on every server-rendered page. Budget roughly **one extra sprint**, mostly in Sprints 1–2.

**The rule that keeps it honest:** business logic never enters `apps/web`. Next.js renders, validates input shape, and forwards. Nest decides. The moment a booking rule lives in a React Server Component, you have two backends.

---

## 3. Stack

| Layer | Choice | Why this one |
|---|---|---|
| Language | TypeScript (strict) | One language across web, API, and worker |
| Frontend | **Next.js 15**, App Router | Three surfaces (customer / provider / admin) via route groups. Server Components keep JS payload small on 3G |
| API | **NestJS 11** | DI and module boundaries matter when the credit ledger must be the only write path to money |
| Worker | NestJS standalone application context | Same providers as the API, no HTTP listener |
| Runtime | Node 22 LTS | |
| Monorepo | pnpm workspaces + Turborepo | |
| DB | **PostgreSQL 16** + PostGIS + `btree_gist` + `pgcrypto` | PostGIS does proximity ranking natively; `btree_gist` gives exclusion constraints that make double-booking *structurally impossible* (§9.4) |
| ORM | **Prisma 6** | Best-in-class generated types, `$transaction` with a real interactive client, migration tooling that produces reviewable SQL files. **Known cost:** PostGIS columns and `FOR UPDATE` are outside the query builder — they go through `$queryRaw`, and every such site is called out below (§6.1) |
| Migrations | `prisma migrate deploy`, run in a one-shot container. Prisma takes its own Postgres advisory lock, so no extra locking wrapper is needed | |
| Queue / scheduler | **pg-boss** | Postgres-backed. No Redis, transactionally consistent with business data, survives restarts. You need timers everywhere (10-min offer expiry, 12-hour bid windows, no-show sweeps) |
| Auth | Passport JWT, dual transport (cookie + Bearer), rotating refresh tokens | |
| Validation | **Zod** in `packages/contracts`, at every trust boundary | |
| File storage | Local FS behind a `StorageAdapter` interface | Swap to S3 in Phase 2 by writing one class |
| Image processing | `sharp` | Resize, re-encode, **strip EXIF** (§14.3) |
| Maps | **MapLibre GL JS** + OpenStreetMap raster tiles | No API key, no credit card, no billing account |
| SMS | **Sparrow SMS** behind a `Notifier` interface | Only external dependency. Dev/staging use a DB-backed fake |
| Realtime | **SSE** via Nest `@Sse()` | Job status and bid feeds are one-directional. WebSockets are unjustified here |
| API docs | `@nestjs/swagger` → generated typed client | The main payoff of the split — do not skip it |
| Styling | Tailwind + shadcn/ui | |
| Logging | `pino` → JSON files → `logrotate` | |
| Errors | Self-hosted GlitchTip (Sentry-compatible, far lighter) | |
| Proxy / TLS | Caddy | Automatic HTTPS, one config file |
| Orchestration | Docker Compose, single VPS | Kubernetes at this stage is self-harm |
| Tests | Vitest, Supertest, Playwright | |

**Hosting.** 4 vCPU / 8 GB / 100 GB NVMe is comfortable for pilot volumes (200 jobs over 8 weeks). Nepali hosting gives data residency but weaker uptime and no snapshot tooling; Singapore (DigitalOcean/Vultr/Linode) gives ~60ms RTT to Kathmandu and reliable snapshots. **Recommend Singapore for Phase 1**, with everything in Docker and the DB dump portable in case data-localisation rules tighten.

---

## 4. Repository and shared contracts

```
/apps
  /web                     # Next.js 15 — customer, provider, admin surfaces
  /api                     # NestJS — HTTP API
  /worker                  # NestJS standalone context — pg-boss consumers
/packages
  /contracts               # Zod schemas + inferred types. Shared by all three.
  /db                      # schema.prisma, migrations, PrismaService, TransactionHost
  /core                    # Pure domain logic — no I/O, no clock, no fetch
  /adapters                # StorageAdapter, Notifier, Clock implementations
/docker
turbo.json
pnpm-workspace.yaml
```

**`packages/core` rule:** pure functions over plain data. No DB calls, no `Date.now()`, no `fetch`. Inject a `Clock`. This is what makes the credit ledger and cascade testable without a database, and those two are where correctness actually matters.

**`packages/contracts` is the seam.** Every request and response shape is a Zod schema there; Nest validates against it, Next infers types from it. One definition, no drift.

```ts
// packages/contracts/src/jobs.ts
export const CreateExpressJob = z.object({
  serviceId: z.string().uuid(),
  scheduledStart: z.string().datetime(),
  address: z.object({
    lat: z.number().min(26).max(31),      // Nepal bounds — cheap sanity guard
    lng: z.number().min(80).max(89),
    landmark: z.string().min(3).max(200),
    ward: z.string().min(1).max(10),
  }),
  requiresFemaleWorker: z.boolean().default(false),
});
export type CreateExpressJob = z.infer<typeof CreateExpressJob>;
```

### Module graph

```
AppModule
├── ConfigModule          (global, Zod-validated env)
├── PrismaModule          (global, PrismaService + TransactionHost)
├── QueueModule           (global, pg-boss client)
├── AuthModule            OTP, JWT issue/refresh, guards, strategies
├── UsersModule
├── ProvidersModule       businesses, workers, roster
├── CatalogueModule       services, price rules, resolvePrice
├── JobsModule            state machine, booking, lifecycle, SSE
│    └── AssignmentModule cascade, ranking, accept/decline
├── BiddingModule         post, fan-out, blind bids, award
├── CreditsModule         ledger, applyCredit, top-ups, reconciliation
├── RatingsModule         blind ratings, disputes, strikes
├── QualityModule         composite score, leakage queries
├── FilesModule           upload, sharp pipeline, encrypted stream, access log
├── NotificationsModule   SMS outbox
├── AdminModule           ops console endpoints
└── HealthModule          @nestjs/terminus
```

`CreditsModule` exports exactly one write path — `CreditsService.apply()` — and nothing else. No other module may reach `prisma.creditAccount` / `prisma.creditLedger` directly. Enforce with an ESLint `no-restricted-syntax` rule banning those two model accessors (and any `$queryRaw` naming the tables) outside `CreditsModule`.

---

## 5. Domain model — job state machine

```
                    ┌──────────────────────────────────┐
                    ▼                                  │
DRAFT ──▶ REQUESTED ──▶ ASSIGNING ──▶ ASSIGNED ──▶ EN_ROUTE ──▶ IN_PROGRESS ──▶ COMPLETED ──▶ CLOSED
  │  (express)           │  cascade      │              │             │               │
  │                      │  exhausted    │              │             │               ├──▶ DISPUTED ──▶ CLOSED
  │                      ▼               │              │             │               │
  │              ASSIGNMENT_FAILED       │              │             │               │
  │                                      │              │             │
  └──▶ POSTED ──▶ BIDDING ──▶ AWARDED ───┘              │             │
       (quote)      │                                   │             │
                    ▼                                   ▼             ▼
                 EXPIRED                    CANCELLED_BY_CUSTOMER / CANCELLED_BY_PROVIDER
                                            NO_SHOW_CUSTOMER / NO_SHOW_PROVIDER
```

```ts
// packages/core/jobs/transitions.ts
export const ALLOWED: Record<JobStatus, JobStatus[]> = {
  DRAFT:        ['REQUESTED', 'POSTED'],
  REQUESTED:    ['ASSIGNING', 'CANCELLED_BY_CUSTOMER'],
  ASSIGNING:    ['ASSIGNED', 'ASSIGNMENT_FAILED', 'CANCELLED_BY_CUSTOMER'],
  POSTED:       ['BIDDING', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'],
  BIDDING:      ['AWARDED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'],
  AWARDED:      ['ASSIGNED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_PROVIDER'],
  ASSIGNED:     ['EN_ROUTE', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_PROVIDER', 'NO_SHOW_PROVIDER'],
  EN_ROUTE:     ['IN_PROGRESS', 'NO_SHOW_CUSTOMER', 'NO_SHOW_PROVIDER', 'CANCELLED_BY_CUSTOMER'],
  IN_PROGRESS:  ['COMPLETED', 'DISPUTED'],
  COMPLETED:    ['DISPUTED', 'CLOSED'],
  DISPUTED:     ['CLOSED'],
  ASSIGNMENT_FAILED: [], EXPIRED: [], CLOSED: [],
  CANCELLED_BY_CUSTOMER: [], CANCELLED_BY_PROVIDER: [],
  NO_SHOW_CUSTOMER: [], NO_SHOW_PROVIDER: [],
};

export function assertTransition(from: JobStatus, to: JobStatus) {
  if (!ALLOWED[from].includes(to)) throw new DomainError('INVALID_TRANSITION', `${from} → ${to}`);
}
```

`JobStateService.transition()` is the only code permitted to write `jobs.status`. Every transition writes a `job_events` row in the same transaction. `job_events` is append-only and is simultaneously your audit log, your dispute evidence, and your analytics source. Never `UPDATE` or `DELETE` from it.

---

## 6. Database schema

Abbreviated to the tables where the logic lives. Full DDL in `/packages/db/migrations`.

```sql
create extension if not exists postgis;
create extension if not exists btree_gist;
create extension if not exists pgcrypto;

-- ─── identity ────────────────────────────────────────────────
create table users (
  id              uuid primary key default gen_random_uuid(),
  phone_e164      text not null unique,          -- +9779XXXXXXXX
  role            text not null check (role in ('CUSTOMER','PROVIDER_ADMIN','OPS','SUPERADMIN')),
  display_name    text not null,
  status          text not null default 'PENDING_VERIFICATION',
  created_at      timestamptz not null default now()
);

create table refresh_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id),
  token_hash    text not null unique,
  family_id     uuid not null,              -- reuse detection: replay revokes the family
  revoked_at    timestamptz,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now()
);

create table customer_profiles (
  user_id         uuid primary key references users(id),
  id_doc_id       uuid references stored_files(id),
  verified_at     timestamptz,
  booking_privilege text not null default 'FULL'   -- FULL | QUOTE_ONLY | SUSPENDED
);

create table provider_businesses (
  id              uuid primary key default gen_random_uuid(),
  legal_name      text not null,
  pan             text not null unique,
  owner_user_id   uuid not null references users(id),
  base_point      geography(Point,4326) not null,
  service_radius_m int not null default 8000,
  status          text not null default 'PENDING',  -- PENDING|ACTIVE|WARNED|EXPRESS_SUSPENDED|SUSPENDED
  express_suspended_until timestamptz,
  created_at      timestamptz not null default now()
);

create table workers (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references provider_businesses(id),
  first_name      text not null,
  last_initial    char(1) not null,        -- NEVER store/display full surname (PRD §10.4)
  gender          text check (gender in ('F','M','OTHER')),
  photo_file_id   uuid references stored_files(id),
  id_number_enc   bytea,                   -- AES-256-GCM, see §14.2
  active          boolean not null default true
);

-- ─── catalogue & pricing ─────────────────────────────────────
create table services (
  id              uuid primary key default gen_random_uuid(),
  category        text not null,           -- CLEANING | REPAIR | FITNESS ...
  name            text not null,
  base_price_paisa bigint not null,        -- integer paisa. NEVER float for money
  duration_min    int not null,
  lane            text not null default 'BOTH' check (lane in ('EXPRESS','QUOTE','BOTH')),
  active          boolean not null default true
);

create table price_rules (
  id              uuid primary key default gen_random_uuid(),
  service_id      uuid references services(id),   -- null = applies to all
  label           text not null,                  -- shown to customer: "Festival demand +50%"
  multiplier      numeric(4,2) not null check (multiplier between 1.00 and 1.50),
  active_range    tstzrange not null,
  dow_mask        int not null default 127,       -- bitmask Mon..Sun
  hour_start      int not null default 0,
  hour_end        int not null default 24,
  priority        int not null default 0
);

-- ─── jobs ────────────────────────────────────────────────────
create table jobs (
  id                  uuid primary key default gen_random_uuid(),
  lane                text not null check (lane in ('EXPRESS','QUOTE')),
  status              text not null,
  customer_id         uuid not null references users(id),
  service_id          uuid references services(id),
  category            text not null,
  address_point       geography(Point,4326) not null,
  landmark            text not null,
  ward                text not null,
  requires_female_worker boolean not null default false,
  scheduled_start     timestamptz not null,
  scheduled_end       timestamptz not null,
  price_snapshot      jsonb not null,     -- {base, multiplier, ruleLabel, total} frozen at booking
  agreed_price_paisa  bigint,             -- express: from snapshot; quote: winning bid
  assigned_business_id uuid references provider_businesses(id),
  assigned_worker_id  uuid references workers(id),
  credit_cost         int,
  bidding_closes_at   timestamptz,
  created_at          timestamptz not null default now()
);

-- Structural double-booking prevention. This is the constraint that saves you.
alter table jobs add constraint no_worker_overlap
  exclude using gist (
    assigned_worker_id with =,
    tstzrange(scheduled_start, scheduled_end, '[)') with &&
  ) where (status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS'));

create index jobs_geo_idx on jobs using gist (address_point);
create index jobs_status_sched_idx on jobs (status, scheduled_start);

create table job_events (            -- append-only
  id          bigserial primary key,
  job_id      uuid not null references jobs(id),
  from_status text,
  to_status   text not null,
  actor_type  text not null,          -- CUSTOMER|PROVIDER|OPS|SYSTEM
  actor_id    uuid,
  reason_code text,
  meta        jsonb not null default '{}',
  created_at  timestamptz not null default now()
);

-- ─── assignment cascade ──────────────────────────────────────
create table assignment_attempts (
  id           uuid primary key default gen_random_uuid(),
  job_id       uuid not null references jobs(id),
  business_id  uuid not null references provider_businesses(id),
  position     int not null,
  score        numeric(6,4) not null,
  status       text not null default 'QUEUED',  -- QUEUED|OFFERED|ACCEPTED|DECLINED|EXPIRED|VOID
  offered_at   timestamptz,
  expires_at   timestamptz,
  responded_at timestamptz,
  unique (job_id, position)
);

-- ─── bids ────────────────────────────────────────────────────
create table bids (
  id           uuid primary key default gen_random_uuid(),
  job_id       uuid not null references jobs(id),
  business_id  uuid not null references provider_businesses(id),
  amount_paisa bigint not null,
  eta_note     text,
  status       text not null default 'ACTIVE',  -- ACTIVE|WON|LOST|WITHDRAWN
  created_at   timestamptz not null default now(),
  unique (job_id, business_id)                  -- one bid per business per job
);

-- ─── credits: append-only ledger ─────────────────────────────
create table credit_accounts (
  business_id     uuid primary key references provider_businesses(id),
  billing_mode    text not null default 'PREPAID' check (billing_mode in ('PREPAID','POSTPAID')),
  balance         int not null default 0,
  credit_limit    int not null default 0,        -- postpaid: how far below zero allowed
  updated_at      timestamptz not null default now(),
  constraint balance_floor check (balance >= -credit_limit)
);

create table credit_ledger (            -- append-only, never updated
  id              bigserial primary key,
  business_id     uuid not null references provider_businesses(id),
  delta           int not null,          -- + grant/topup/refund, − charge/penalty
  balance_after   int not null,
  reason          text not null,         -- SIGNUP_GRANT|TOPUP|JOB_CHARGE|REFUND_NO_SHOW|
                                         -- REFUND_FAKE_JOB|PENALTY_LATE_CANCEL|PENALTY_NO_SHOW|
                                         -- PENALTY_LEAKAGE|ADMIN_ADJUST|GRANT_EXPIRY
  job_id          uuid references jobs(id),
  actor_user_id   uuid references users(id),
  note            text,
  idempotency_key text not null unique,   -- ← the whole safety mechanism
  created_at      timestamptz not null default now()
);

-- ─── strikes ─────────────────────────────────────────────────
create table strikes (
  id          uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('CUSTOMER','BUSINESS')),
  subject_id  uuid not null,
  weight      int not null default 1,
  reason_code text not null,
  job_id      uuid references jobs(id),
  created_at  timestamptz not null default now()
);
create index strikes_lookup on strikes (subject_type, subject_id, created_at desc);

-- ─── ratings ─────────────────────────────────────────────────
create table ratings (
  id          uuid primary key default gen_random_uuid(),
  job_id      uuid not null references jobs(id),
  direction   text not null check (direction in ('C2P','P2C')),
  stars       int not null check (stars between 1 and 5),
  on_time     boolean,
  as_described boolean,
  would_rebook boolean,
  reason_code text,                     -- required when stars <= 3
  comment     text,
  visible_at  timestamptz,              -- blind until both submit or +7d
  created_at  timestamptz not null default now(),
  unique (job_id, direction)
);

-- ─── chat ────────────────────────────────────────────────────
create table chat_messages (
  id          bigserial primary key,
  job_id      uuid not null references jobs(id),
  sender_user_id uuid not null references users(id),
  body_raw    text not null,            -- ops-only. Never serialised to a client.
  body_display text not null,           -- redacted
  flags       text[] not null default '{}',  -- CONTACT_SHARE_SUSPECTED
  created_at  timestamptz not null default now()
);

-- ─── files ───────────────────────────────────────────────────
create table stored_files (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null,          -- ID_DOC | WORKER_PHOTO | JOB_BEFORE | JOB_AFTER | TOPUP_SLIP
  rel_path      text not null,          -- relative to STORAGE_ROOT, never client-visible
  mime          text not null,
  bytes         int not null,
  sha256        text not null,
  encrypted     boolean not null default false,
  owner_user_id uuid references users(id),
  job_id        uuid references jobs(id),
  created_at    timestamptz not null default now()
);

create table file_access_log (          -- required for ID_DOC (§14.2)
  id          bigserial primary key,
  file_id     uuid not null references stored_files(id),
  user_id     uuid not null references users(id),
  ip          inet,
  created_at  timestamptz not null default now()
);
```

**Money rule:** all currency is `bigint` paisa. No floats, no decimals, anywhere, ever. Format only at the render boundary. Prisma maps `bigint` to JS `BigInt` — the contracts layer serialises it as a string, and `packages/core` does arithmetic in `BigInt` throughout. Never `Number()` a paisa value.

### 6.1 Prisma schema mapping

The SQL above is the source of truth for anything Prisma's DSL cannot express. Three categories:

| Category | How it lives in `schema.prisma` | How you use it |
|---|---|---|
| PostGIS `geography(Point,4326)` (`provider_businesses.base_point`, `jobs.address_point`) | `Unsupported("geography(Point,4326)")` | Excluded from the generated client. All reads/writes go through `$queryRaw` (§9.1 ranking already does) |
| Exclusion constraint `no_worker_overlap`, append-only ledger trigger, partial and GiST indexes, `citext`/check constraints | Not represented — they exist only in the migration SQL | Enforced by the DB, surfaced to the app as error codes (`23P01`, `23505`) |
| Extensions | `postgresqlExtensions` preview feature: `extensions = [postgis, btree_gist, pgcrypto]` | Created by the first migration |

Workflow for any DDL Prisma can't generate:

```bash
pnpm prisma migrate dev --create-only -n add_no_worker_overlap   # emits an empty/partial migration
# hand-write the raw SQL into the generated migration.sql
pnpm prisma migrate dev                                          # apply + regenerate client
```

**CI gate:** `prisma migrate diff --from-migrations --to-schema-datamodel --exit-code` must report no drift. A model edited without a migration fails the build. This is the single most important guard in this setup — Prisma will happily let `schema.prisma` and the migration history diverge otherwise.

**Do not use `prisma db push` against any database, ever, including local.** It skips migration history and will silently drop the hand-written constraints above.

---

## 7. Transactions

The credit charge and the job assignment must be one atomic unit across two services. Threading a `tx` handle through every call gets unbearable in Nest, so use `AsyncLocalStorage` — a service method transparently joins whatever transaction is already in flight.

```ts
// packages/db/src/prisma.service.ts
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit()    { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }
}
```

```ts
// packages/db/src/transaction-host.ts
export type Tx = Prisma.TransactionClient;              // PrismaClient minus $transaction/$connect

@Injectable()
export class TransactionHost {
  private readonly als = new AsyncLocalStorage<Tx>();
  constructor(private readonly root: PrismaService) {}

  /** The active transaction, or the root client if none. */
  get db(): PrismaService | Tx {
    return this.als.getStore() ?? this.root;
  }

  /** Joins an existing transaction if one is active; otherwise opens one. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const existing = this.als.getStore();
    if (existing) return fn();
    return this.root.$transaction(tx => this.als.run(tx, fn), {
      maxWait: 5_000,
      timeout: 30_000,                                  // see trap below
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }
}
```

**Prisma-specific traps in this pattern:**

1. **Interactive-transaction timeouts default to 5s (`timeout`) and 2s (`maxWait`).** The accept path (§9.3) does a `FOR UPDATE` lock, a ranking query, a credit mutation, and two updates under contention — 5s is not enough under a 20-way concurrent accept. Set them explicitly, as above, and set them once here rather than per call site.
2. **`$queryRaw` on the root client inside a transaction silently escapes it** — it runs on a different pooled connection, so your `FOR UPDATE` locks nothing. Always call raw through `this.txHost.db`, never through an injected `PrismaService`. Lint this: `PrismaService` may only be injected by `TransactionHost`.
3. Every raw call must be tagged-template `$queryRaw` (parameterised), never `$queryRawUnsafe`. Ban `$queryRawUnsafe` in ESLint outright.

```ts
// apps/api/src/common/transactional.decorator.ts
export function Transactional(): MethodDecorator {
  return (_t, _k, desc: PropertyDescriptor) => {
    const original = desc.value;
    desc.value = function (...args: unknown[]) {
      const host: TransactionHost = this.txHost;
      if (!host) throw new Error('@Transactional requires an injected TransactionHost');
      return host.run(() => original.apply(this, args));
    };
    return desc;
  };
}
```

**Known trap:** `@Transactional` on a method called from *within the same class* is bypassed — it's a `this`-bound call, not a proxied one. Either always cross a service boundary, or call `this.txHost.run()` explicitly. Add a lint rule flagging `this.<decoratedMethod>()`; this is the classic way the pattern silently breaks.

---

## 8. Credit ledger

This is where bugs cost real money and destroy provider trust, so it gets the strictest treatment.

**Invariants**
1. `credit_ledger` is append-only. Enforce with a `BEFORE UPDATE OR DELETE` trigger that raises.
2. Every mutation carries an `idempotency_key`. Retries are free.
3. `credit_accounts.balance` and the ledger are written in the **same transaction**; the balance is a cache, the ledger is truth.
4. A nightly reconciliation asserts `balance == SUM(delta)` per account and alerts loudly on mismatch.

```ts
@Injectable()
export class CreditsService {
  constructor(private readonly txHost: TransactionHost) {}

  @Transactional()
  async apply(m: CreditMutation): Promise<CreditResult> {
    const db = this.txHost.db;

    // 1. Idempotency short-circuit — safe under retry and concurrent duplicates
    const existing = await db.creditLedger.findUnique({
      where: { idempotencyKey: m.idempotencyKey },
      select: { balanceAfter: true },
    });
    if (existing) return { applied: false, balanceAfter: existing.balanceAfter };

    // 2. Serialise on the account row — FOR UPDATE has no query-builder form in Prisma
    const [acct] = await db.$queryRaw<CreditAccountRow[]>`
      select balance, credit_limit, billing_mode
        from credit_accounts where business_id = ${m.businessId}::uuid for update
    `;
    if (!acct) throw new UnknownCreditAccountException(m.businessId);

    // 3. Postpaid may go negative to the limit; prepaid may not go below zero
    const next = acct.balance + m.delta;
    const floor = acct.billing_mode === 'POSTPAID' ? -acct.credit_limit : 0n;
    if (next < floor) throw new InsufficientCreditsException(acct.balance, -m.delta);

    // 4. Ledger row + balance cache, one transaction.
    //    The unique index on idempotency_key is the real guard: a concurrent duplicate
    //    that slipped past step 1 fails here with P2002, which the caller treats as
    //    "already applied" and re-reads. Step 1 is an optimisation, not the guarantee.
    await db.creditLedger.create({ data: { ...m, balanceAfter: next } });
    await db.creditAccount.update({
      where: { businessId: m.businessId },
      data: { balance: next, updatedAt: new Date() },
    });

    return { applied: true, balanceAfter: next };
  }
}
```

**Idempotency key conventions — a spec, not a suggestion:**

| Event | Key |
|---|---|
| Signup grant | `grant:signup:{businessId}` |
| Express charge / Quote award charge | `job:{jobId}:charge` |
| No-show refund | `job:{jobId}:refund:no_show` |
| Fake-job refund | `job:{jobId}:refund:fake` |
| Late-cancel penalty | `job:{jobId}:penalty:late_cancel` |
| Manual top-up | `topup:{topupRequestId}` |
| Admin adjustment | `admin:{adjustmentId}` |

Because charge and refund keys are distinct and each is unique, a job can never be double-charged or double-refunded, regardless of how many times a retry or an impatient admin fires the action.

### 8.1 Value-banded cost (PRD §7.2)

```ts
const BANDS = [
  { maxPaisa:   200_000, credits:  5 },   // < Rs 2,000
  { maxPaisa:   500_000, credits: 10 },   // Rs 2,000–5,000
  { maxPaisa: 1_500_000, credits: 25 },   // Rs 5,000–15,000
  { maxPaisa:  Infinity, credits: 50 },
];
export const creditCostFor = (p: number) => BANDS.find(b => p < b.maxPaisa)!.credits;
```

Snapshot `credit_cost` onto the job at charge time. Band changes must never retroactively alter a charged job.

### 8.2 Manual top-up (no payment integration)

```
Provider submits TopupRequest { amountNpr, method: BANK|ESEWA_MANUAL, reference, slipFileId }
  → PENDING
  → Ops verifies against the bank statement out-of-band
  → APPROVE → CreditsService.apply(+credits, 'TOPUP', key=`topup:{id}`)
  → REJECT  → reason recorded, provider notified by SMS
```

Unique index on `(method, reference)` stops the same deposit slip being claimed twice. Every approval records the ops user id. Daily CSV export of approved top-ups for manual bank reconciliation.

**Do not build a fake payment gateway.** A mock checkout that pretends to charge is worse than an honest manual flow — it will leak into production and it teaches providers the wrong mental model. Show the bank details, take the slip, have a human approve it.

---

## 9. Express assignment cascade

The hardest concurrency surface in the system. Three things race: two providers accepting the same offer, an offer expiring mid-accept, and a customer cancelling mid-cascade.

### 9.1 Candidate ranking

```sql
with candidates as (
  select
    pb.id,
    st_distance(pb.base_point, $1::geography) as dist_m,
    coalesce(q.composite, 4.0)                as quality,
    coalesce(q.acceptance_rate, 0.8)          as acceptance,
    (select count(*) from jobs j
      where j.assigned_business_id = pb.id
        and j.scheduled_start::date = $2::date
        and j.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')) as load_today
  from provider_businesses pb
  join business_services bs on bs.business_id = pb.id and bs.service_id = $3
  left join provider_quality_scores q on q.business_id = pb.id
  join credit_accounts ca on ca.business_id = pb.id
  where pb.status = 'ACTIVE'
    and (pb.express_suspended_until is null or pb.express_suspended_until < now())
    and st_dwithin(pb.base_point, $1::geography, pb.service_radius_m)
    and ca.balance >= $4                                   -- can afford the charge
    and ($5 = false or exists (                            -- female worker required?
          select 1 from workers w
           where w.business_id = pb.id and w.gender = 'F' and w.active))
    and not exists (                                       -- customer blocklist
          select 1 from blocklist b
           where b.customer_id = $6 and b.business_id = pb.id)
    and not exists (                                       -- no capacity conflict
          select 1 from jobs j
           where j.assigned_business_id = pb.id
             and j.status in ('ASSIGNED','EN_ROUTE','IN_PROGRESS')
             and tstzrange(j.scheduled_start, j.scheduled_end, '[)')
                 && tstzrange($7, $8, '[)'))
)
select *, (
    0.35 * (1 - least(dist_m / 8000.0, 1))
  + 0.30 * ((quality - 3.0) / 2.0)
  + 0.20 * acceptance
  + 0.15 * (1 - least(load_today / 6.0, 1))
) as score
from candidates
order by score desc
limit 10;
```

Weights live in a config table so ops can tune without a deploy. Log the full scored candidate list into `job_events.meta` — when a provider asks "why didn't I get that job," you need an answer.

### 9.2 Cascade orchestration (worker handlers)

```ts
// apps/worker/src/handlers/assignment.handlers.ts
const OFFER_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;

@Injectable()
export class AssignmentHandlers {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly ranking: RankingService,
    private readonly jobs: JobStateService,
    private readonly queue: QueueService,
    private readonly notify: NotificationsService,
  ) {}

  @Transactional()
  async start({ jobId }: { jobId: string }) {
    const job = await this.jobs.lock(jobId);
    if (job.status !== 'REQUESTED') return;                  // cancelled/raced — drop
    const cands = await this.ranking.rank(job);
    if (!cands.length) return this.jobs.failAssignment(jobId, 'NO_CANDIDATES');

    await this.txHost.db.assignmentAttempt.createMany({
      data: cands.slice(0, MAX_ATTEMPTS).map((c, i) => ({
        jobId, businessId: c.id, position: i, score: c.score,
      })),
    });
    await this.jobs.transition(jobId, 'ASSIGNING', { actorType: 'SYSTEM' });
    await this.queue.send('assignment.offer', { jobId, position: 0 });
  }

  async offer({ jobId, position }: OfferJob) {
    const expiresAt = new Date(Date.now() + OFFER_TTL_MS);
    const ok = await this.txHost.run(async () => {
      const job = await this.jobs.lock(jobId);
      if (job.status !== 'ASSIGNING') return false;
      // updateMany returns { count } — that count IS the compare-and-swap result
      const { count } = await this.txHost.db.assignmentAttempt.updateMany({
        where: { jobId, position, status: 'QUEUED' },
        data: { status: 'OFFERED', offeredAt: new Date(), expiresAt },
      });
      return count > 0;
    });
    if (!ok) return;

    await this.notify.sms(/* business phone */, 'OFFER_RECEIVED', { jobId });
    await this.queue.sendAt('assignment.expire', { jobId, position }, expiresAt);
  }

  async expire({ jobId, position }: OfferJob) {
    const moved = await this.txHost.run(async () =>
      (await this.txHost.db.assignmentAttempt.updateMany({
        where: { jobId, position, status: 'OFFERED' },   // ← count 0 if already ACCEPTED
        data: { status: 'EXPIRED', respondedAt: new Date() },
      })).count > 0,
    );
    if (!moved) return;                               // provider accepted in time

    if (position + 1 < MAX_ATTEMPTS) {
      await this.queue.send('assignment.offer', { jobId, position: position + 1 });
    } else {
      await this.jobs.failAssignment(jobId, 'CASCADE_EXHAUSTED');
      await this.notify.opsAlert('ASSIGNMENT_FAILED', { jobId });
      await this.notify.sms(/* customer */, 'SLOT_UNAVAILABLE', { jobId });
    }
  }
}
```

### 9.3 Accept — the critical section

```ts
@Injectable()
export class AssignmentService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly credits: CreditsService,
    private readonly jobs: JobStateService,
    private readonly ranking: RankingService,
  ) {}

  @Transactional()
  async accept(jobId: string, businessId: string, actorUserId: string) {
    const db = this.txHost.db;

    const job = await this.jobs.lock(jobId);                       // SELECT ... FOR UPDATE
    if (job.status !== 'ASSIGNING') throw new OfferNoLongerValidException();

    // Raw: Prisma cannot express `expires_at > now()` against DB time, and updateMany
    // gives no returning clause. Both matter here — clock skew between app and DB is
    // exactly the kind of thing that makes an expired offer win.
    const [attempt] = await db.$queryRaw<AssignmentAttemptRow[]>`
      update assignment_attempts
         set status = 'ACCEPTED', responded_at = now()
       where job_id = ${jobId}::uuid and business_id = ${businessId}::uuid
         and status = 'OFFERED' and expires_at > now()
      returning *
    `;
    if (!attempt) throw new OfferExpiredException();

    const worker = await this.ranking.pickWorker(businessId, job);  // honours female-required
    if (!worker) throw new NoWorkerAvailableException();

    const cost = creditCostFor(job.priceSnapshot.total);
    await this.credits.apply({                                      // joins this transaction
      businessId, delta: -cost, reason: 'JOB_CHARGE', jobId,
      actorUserId, idempotencyKey: `job:${jobId}:charge`,
    });

    try {
      await db.job.update({
        where: { id: jobId },
        data: {
          assignedBusinessId: businessId,
          assignedWorkerId: worker.id,
          creditCost: cost,
          agreedPricePaisa: job.priceSnapshot.total,
        },
      });
    } catch (e) {
      if (isExclusionViolation(e)) throw new NoWorkerAvailableException();   // 23P01
      throw e;
    }

    await this.jobs.transition(jobId, 'ASSIGNED', { actorType: 'PROVIDER', actorId: actorUserId });
    await db.assignmentAttempt.updateMany({
      where: { jobId, status: 'QUEUED' },
      data: { status: 'VOID' },
    });

    return { workerId: worker.id, creditsCharged: cost };
  }
}
```

### 9.4 Why the exclusion constraint matters

Two concurrent transactions can both pass an application-level "is this worker free?" check and both write. The `no_worker_overlap` GiST exclusion constraint makes the second write fail at the database level with `23P01`. Application-level capacity checks are an optimisation for good error messages; **the constraint is the actual guarantee.**

**Prisma caveat — `isExclusionViolation` is not a one-liner.** Prisma maps only a handful of Postgres SQLSTATEs to `PrismaClientKnownRequestError` codes; `23505` becomes `P2002`, but **`23P01` is not mapped** and arrives as a `PrismaClientUnknownRequestError` (or, from `$queryRaw`, a `P2010` carrying the driver error). So:

```ts
// packages/db/src/pg-errors.ts
const sqlState = (e: unknown): string | undefined =>
  (e as any)?.meta?.code                                  // P2010 from $queryRaw
  ?? (e as any)?.meta?.driver_adapter_error?.cause?.code
  ?? /\b(\d{2}[0-9A-Z]{3})\b/.exec((e as any)?.message ?? '')?.[1];

export const isExclusionViolation = (e: unknown) => sqlState(e) === '23P01';
export const isUniqueViolation    = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
```

The message regex is a fallback, and it is load-bearing — **pin it with a test that provokes a real `23P01` against a real Postgres.** A Prisma minor upgrade that reshapes the error object must fail CI, not silently turn a caught double-booking into a 500.

**Required CI test:** fire 20 simultaneous `accept()` calls for one job. Assert exactly one succeeds, exactly one credit charge exists, no worker is double-booked.

---

## 10. Quote lane

```ts
@Injectable()
export class BiddingService {
  @Transactional()
  async open(jobId: string) {
    const closesAt = new Date(Date.now() + 12 * 3600_000);
    await this.txHost.db.job.update({ where: { id: jobId }, data: { biddingClosesAt: closesAt } });
    await this.jobs.transition(jobId, 'BIDDING', { actorType: 'SYSTEM' });
    await this.fanOutToMatchingProviders(jobId);       // reuses §9.1 filters, no scoring
    await this.queue.sendAt('bidding.close', { jobId }, closesAt);
  }

  @Transactional()
  async submitBid(jobId: string, businessId: string, amountPaisa: number, note?: string) {
    const job = await this.jobs.lock(jobId);
    if (job.status !== 'BIDDING' || job.biddingClosesAt < new Date())
      throw new BiddingClosedException();

    await this.txHost.db.bid.upsert({                 // allow revision before close
      where:  { jobId_businessId: { jobId, businessId } },
      create: { jobId, businessId, amountPaisa, etaNote: note },
      update: { amountPaisa, etaNote: note, createdAt: new Date() },
    });

    const count = await this.txHost.db.bid.count({ where: { jobId } });
    if (count >= 5) await this.queue.send('bidding.close', { jobId });   // PRD Q-2
  }
}
```

Award mirrors §9.3: lock job → validate bid `ACTIVE` → charge `creditCostFor(bid.amount)` with key `job:{jobId}:charge` → `AWARDED` then `ASSIGNED` → mark other bids `LOST` → notify.

`upsert` only compiles to a native `INSERT … ON CONFLICT DO UPDATE` when Prisma's fast-path conditions hold; otherwise it is a read-then-write and a double-tap from one provider races to `P2002`. Catch `isUniqueViolation` and retry once — the second pass takes the update branch.

If `bidding.close` fires with zero bids: transition `EXPIRED`, SMS the customer, offer the nearest Express service (PRD Q-5).

**Blind bidding (PRD Q-4) is enforced in the mapper, not the UI** — see §16.

---

## 11. Pricing and surge

```ts
export function resolvePrice(service: Service, at: Date, rules: PriceRule[]): PriceSnapshot {
  const applicable = rules
    .filter(r => within(r.activeRange, at) && dowMatches(r.dowMask, at) && hourMatches(r, at))
    .filter(r => r.serviceId === null || r.serviceId === service.id)
    .sort((a, b) => b.priority - a.priority);

  const rule = applicable[0];
  const multiplier = Math.min(rule?.multiplier ?? 1.0, 1.5);      // hard cap, PRD §5.1
  return {
    base: service.basePricePaisa,
    multiplier,
    ruleLabel: multiplier > 1 ? rule.label : null,
    total: Math.round(service.basePricePaisa * multiplier),
  };
}
```

1. **Snapshot at booking.** `jobs.price_snapshot` is written once and never recomputed. If ops edits a rule tomorrow, yesterday's jobs, invoices, and credit bands must not move.
2. **Surface the label.** If `multiplier > 1`, the customer must see the reason string before confirming. Silent surge during Dashain is the kind of thing that ends up on social media with a screenshot.
3. **Timezone.** Asia/Kathmandu is UTC+05:45. Store `timestamptz`, compute all day-of-week and hour-window logic in `Asia/Kathmandu`, never UTC. The 45-minute offset breaks naive assumptions in most date libraries — use `Temporal` or `date-fns-tz` and test the boundary explicitly.

---

## 12. Cancellation, strikes, no-show

```ts
const CUSTOMER_POLICY = [
  { minHoursBefore: 12, strikes: 0, refundProvider: true },
  { minHoursBefore: 2,  strikes: 1, refundProvider: true },
  { minHoursBefore: 0,  strikes: 1, refundProvider: true },
];
const CUSTOMER_NO_SHOW = { strikes: 2, refundProvider: true, goodwillCredits: 5 };

const PROVIDER_POLICY = [
  { minHoursBefore: 12, refund: true,  penalty: 0 },
  { minHoursBefore: 2,  refund: false, penalty: 0 },
  { minHoursBefore: 0,  refund: false, penalty: 10 },
];
const PROVIDER_NO_SHOW = { refund: false, penalty: 25, expressSuspendDays: 7 };
```

Privilege enforcement runs at booking time, synchronously:

```ts
async bookingPrivilege(customerId: string): Promise<Privilege> {
  const [{ weight }] = await this.txHost.db.$queryRaw<{ weight: number }[]>`
    select coalesce(sum(weight), 0)::int as weight
      from strikes
     where subject_type = 'CUSTOMER' and subject_id = ${customerId}::uuid
       and created_at > now() - interval '60 days'
  `;
  if (weight >= 5) return 'SUSPENDED';
  if (weight >= 3) return 'QUOTE_ONLY';   // loses auto-assign, keeps the marketplace
  return 'FULL';
}
```

`QUOTE_ONLY` is the right shape of penalty in a market this small: it removes the privilege of being handed a worker instantly without cutting the customer off.

**No-show detection:** `job.noshow.sweep` runs every 10 minutes over jobs still `ASSIGNED`/`EN_ROUTE` 30+ minutes past `scheduled_start`. It does **not** auto-penalise — it creates an ops queue item. Automatic penalties on ambiguous evidence will cost you providers. A human confirms, then the ledger moves.

---

## 13. Ratings, disputes, quality, leakage

**Blind ratings.** `visible_at` is set when both sides submit, or 7 days after completion, whichever is first. This is the single most effective anti-retaliation mechanic and it prevents the mutual-5-star equilibrium.

**Structured answers beat stars.** `on_time`, `as_described`, `would_rebook` are the signal; `stars` alone converges on 4.9 everywhere. `reason_code` is required when `stars <= 3`.

**Nightly `quality.recompute`:**

```sql
insert into provider_quality_scores (business_id, composite, rebook_rate, acceptance_rate, computed_at)
select
  b.id,
  round((
      0.30 * coalesce(avg(r.stars) filter (where r.direction='C2P'), 4.0)
    + 0.25 * (5 * coalesce(avg(case when r.would_rebook then 1 else 0 end), 0.7))
    + 0.20 * (5 * (1 - coalesce(noshow.rate, 0)))
    + 0.15 * (5 * coalesce(ontime.rate, 0.8))
    + 0.10 * (5 * (1 - coalesce(disp.rate, 0)))
  )::numeric, 4),
  ...
from provider_businesses b
left join ... -- 90-day rolling window
group by b.id
on conflict (business_id) do update set ...;
```

**Public metric is `would_rebook %`, not the star average** (PRD §12). The composite is internal, drives §9.1 ranking only, and must never appear in any API response — providers who can see it will optimise it directly.

Threshold actions (PRD §12) are applied by the same job, writing `provider_businesses.status`. Any automatic move to `SUSPENDED` creates an ops review item rather than taking effect immediately.

**Disputes:** raised within 48h by either side; evidence is before/after photos, check-in/out timestamps, chat, and the job spec; ops arbitrates with a 24h first response and 72h resolution. Outcomes write to the ledger through `CreditsService.apply()` like everything else.

**Leakage watch, weekly:**

```sql
-- Customers who booked exactly once, ≥21 days ago, never returned
select c.user_id, j.assigned_business_id, j.id, j.created_at
from jobs j
join customer_profiles c on c.user_id = j.customer_id
where j.status = 'COMPLETED'
group by c.user_id, j.assigned_business_id, j.id, j.created_at
having count(*) over (partition by c.user_id) = 1
   and j.created_at < now() - interval '21 days';

-- Repeated award → cancel between the same pair (the classic pattern)
select assigned_business_id, customer_id, count(*) n
from jobs
where status in ('CANCELLED_BY_CUSTOMER','CANCELLED_BY_PROVIDER')
  and created_at > now() - interval '90 days'
group by 1, 2 having count(*) >= 2;
```

These produce a review queue for a human. **Never auto-penalise on a leakage signal** — the false-positive rate is high and wrongly accusing a provider of stealing customers loses them permanently.

---

## 14. Files, PII, security

### 14.1 Storage adapter

```ts
export interface StorageAdapter {
  put(kind: FileKind, buf: Buffer, mime: string): Promise<StoredFileRef>;
  getStream(id: string): Promise<Readable>;
  delete(id: string): Promise<void>;
}
// Phase 1: LocalDiskStorage → STORAGE_ROOT/{kind}/{yyyy}/{mm}/{uuid}
// Phase 2: S3Storage — same interface, one class.
```

`STORAGE_ROOT` sits on a **separate mounted volume** so a container rebuild can't wipe uploads. Both `api` and `worker` mount it.

### 14.2 ID documents

- Encrypted at rest, per file, **AES-256-GCM**. Key from `FILE_ENC_KEY` (32 bytes, base64), never in the repo. IV and auth tag prefixed to the ciphertext.
- Served only through an authenticated controller — never `/public`, never a guessable static path:

```ts
@Get('files/:id')
@UseGuards(JwtAuthGuard, PolicyGuard)
@Policy('file:read')
async get(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res({ passthrough: true }) res) {
  const file = await this.files.metadata(id);
  await this.files.logAccess(id, u.userId);              // mandatory for ID_DOC
  res.set({ 'Content-Type': file.mime, 'Cache-Control': 'private, no-store' });
  return new StreamableFile(await this.files.decryptedStream(id));
}
```

- Retention: delete ID images 90 days after verification; keep `verified_at` and a hash. You do not need to hold a citizenship card forever, and holding it is pure downside risk.
- Never log file paths or ID numbers. Configure `pino` redaction for `idNumber`, `phone`, `body_raw`.

### 14.3 Job photos

Upload uses `FileInterceptor` with **memory storage** — never disk, since multer's disk storage writes an unencrypted temp file. Then `sharp`: `.rotate()` (apply then discard EXIF orientation) → resize max 1600px → re-encode WebP q80 → **write with no metadata**.

Stripping EXIF is not optional: phone photos carry GPS coordinates of the customer's home, and those must not survive into a file a provider can download.

Cap `limits: { fileSize: 8 * 1024 * 1024 }`. Validate magic bytes, not the declared MIME type.

Before/after photos are mandatory for cleaning and repair — enforced as a precondition of the `IN_PROGRESS → COMPLETED` transition.

### 14.4 Contact redaction

```ts
const NP_PHONE = /(?:\+?977[-\s]?)?9[678]\d{8}/g;
const ANY_LONG_DIGITS = /\b\d{7,}\b/g;
const WALLET_HINT = /\b(esewa|khalti|imepay|fonepay)\b/gi;

export function redact(body: string) {
  let flagged = false;
  const display = body
    .replace(NP_PHONE, () => { flagged = true; return '[contact hidden]'; })
    .replace(ANY_LONG_DIGITS, () => { flagged = true; return '[number hidden]'; })
    .replace(WALLET_HINT, () => { flagged = true; return '[hidden]'; });
  return { display, flags: flagged ? ['CONTACT_SHARE_SUSPECTED'] : [] };
}
```

Store `body_raw` (ops evidence only, never serialised to a client) and `body_display`. Flagged messages feed the leakage queue. This catches careless sharing, not determined evasion — anyone writing "nine eight four one..." gets through, and that's acceptable. The goal is friction plus a signal, not a wall.

**Masked voice calling is deferred to Phase 2.** Telco number-masking is not practically available in Nepal without an operator agreement. Phase 1 is in-app chat + SMS, with the assigned worker's identity card; ops bridges a call manually when a job genuinely needs one. **Flag to product — the PRD assumes masking exists in v1 and it will not.**

### 14.5 General
- OTP rate limits: 3/hour/phone, 10/hour/IP, via a Postgres counter table (`@nestjs/throttler` with in-memory storage is acceptable while single-instance).
- OTP: 6 digits, 5-minute TTL, hashed with `pgcrypto`, single-use, max 5 verify attempts.
- Argon2id for the admin password fallback.
- Zod-validate every input at the boundary. Never spread a request body into a Prisma `data` or `where` — a stray key becomes a write you did not intend. Pick fields explicitly from the parsed Zod output.
- `$queryRawUnsafe` is banned by lint. All raw SQL is tagged-template `$queryRaw` with `${}` parameters.
- Row-level authorisation lives in one `can()` helper behind `PolicyGuard` — never inline in a controller.

---

## 15. Authentication

Web on `app.yourdomain.com`, API on `api.yourdomain.com`.

```
POST /auth/otp/request  { phone }              → 204, SMS sent
POST /auth/otp/verify   { phone, code }        → sets cookies, returns user
POST /auth/refresh                             → rotates refresh, new access
POST /auth/logout                              → clears cookies, revokes refresh
```

**Tokens**
- Access JWT, 15 min, claims `{ sub, role, businessId? }`
- Refresh token, 30 days, opaque random, **hashed** in `refresh_tokens`, rotated on every use with **reuse detection** — a replayed refresh revokes the whole `family_id`. This is your session-theft tripwire.

**Dual transport, because mobile is coming:**

```ts
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(cfg: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req) => req?.cookies?.access_token ?? null,          // web
        ExtractJwt.fromAuthHeaderAsBearerToken(),             // future mobile
      ]),
      secretOrKey: cfg.get('JWT_ACCESS_SECRET'),
    });
  }
  async validate(p: JwtPayload) {
    return { userId: p.sub, role: p.role, businessId: p.businessId };
  }
}
```

```ts
res.cookie('access_token', token, {
  httpOnly: true, secure: true, sameSite: 'lax',
  domain: '.yourdomain.com',        // shared across app. and api.
  path: '/', maxAge: 15 * 60_000,
});
```

**CORS:** `origin: [WEB_ORIGIN]`, `credentials: true`. Never `origin: '*'` with credentials — it silently fails and you will lose an afternoon to it.

**Local development:** cookie domains do not work across `localhost:3000` and `localhost:3001`. Run Caddy locally, mapping `app.localhost` and `api.localhost` to `.localhost`. **Set this up in Sprint 1** — retrofitting after everyone has hand-rolled workarounds is miserable.

**Guards:**

```ts
@UseGuards(JwtAuthGuard, RolesGuard, PolicyGuard)
@Roles('PROVIDER_ADMIN')
@Policy('offer:accept')
@Post('offers/:id/accept')
async accept(@Param('id') id: string, @CurrentUser() user: AuthUser) { ... }
```

---

## 16. Validation and serialisation

```ts
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private schema: ZodSchema) {}
  transform(value: unknown) {
    const r = this.schema.safeParse(value);
    if (!r.success) throw new BadRequestException(flattenZodError(r.error));
    return r.data;
  }
}

@Post('jobs/express')
create(@Body(new ZodValidationPipe(CreateExpressJob)) dto: CreateExpressJob) { ... }
```

**Never return a raw entity from a controller.** Blind bidding is a serialisation guarantee:

```ts
export const toProviderBidView = (b: Bid, viewerBusinessId: string): ProviderBidView =>
  b.businessId === viewerBusinessId
    ? { id: b.id, mine: true, amountPaisa: b.amountPaisa, status: b.status }
    : { id: b.id, mine: false, status: b.status };   // no amount. ever.
```

CI test: assert the provider bid-list response contains no `amountPaisa` for `mine: false`. A `select *` refactor is the realistic way this leaks.

---

## 17. Realtime

```ts
@Sse('jobs/:id/stream')
@UseGuards(JwtAuthGuard, PolicyGuard)
@Policy('job:read')
stream(@Param('id') id: string): Observable<MessageEvent> {
  return this.jobEvents.forJob(id).pipe(
    map(e => ({ data: toJobStatusView(e) })),
    startWith({ data: { type: 'connected' } }),
  );
}
```

`JobEventsService` publishes to an in-process RxJS `Subject`. **This works only because you run one API instance.** Record it in the runbook: the day you add a second instance, SSE needs Postgres `LISTEN/NOTIFY` fan-out. Not a Phase 1 problem, but a Phase 2 trap if undocumented.

---

## 18. Offline provider check-in

Providers work inside concrete buildings with poor coverage. Check-in, check-out, and photo upload must survive it.

```ts
type QueuedAction = {
  clientId: string;               // uuid v4, generated offline → server idempotency key
  type: 'CHECK_IN' | 'CHECK_OUT' | 'PHOTO';
  jobId: string;
  occurredAt: string;             // client clock — server records both
  payload: unknown;
};
```

Queue in IndexedDB, replay on reconnect. The server accepts `occurredAt` but stores `server_received_at` alongside it. **Disputes use the server timestamp; the UI shows the client one. Never trust a client clock for anything that moves credits.**

Photos queue as Blobs via Background Sync where supported, with an on-reconnect flush fallback. Cap the queue at 50 MB and warn near the limit.

---

## 19. Notifications

```ts
export interface Notifier {
  sms(toE164: string, template: TemplateKey, vars: Record<string, string>): Promise<void>;
}
```

All sends go through an `sms_outbox` table (`PENDING → SENT → FAILED`) with retries and a per-day spend counter. A runaway retry loop on a bad number can send thousands of messages overnight — cap it: max 3 retries, max 10 SMS per user per day, hard global daily ceiling that pages ops.

Templates are DB-managed so ops can edit copy without a deploy. Keep messages under 160 GSM-7 characters — Devanagari forces UCS-2 at 70 chars per segment, one more reason English-only in Phase 1 is cheaper.

---

## 20. API surface

```
POST   /auth/otp/request              { phone }
POST   /auth/otp/verify               { phone, code }
POST   /auth/refresh
POST   /auth/logout

GET    /services
POST   /quotes/price                  { serviceId, scheduledStart } → PriceSnapshot
POST   /jobs/express                  CreateExpressJob
POST   /jobs/quote                    CreateQuoteJob
GET    /jobs/:id
GET    /jobs/:id/stream               SSE
POST   /jobs/:id/cancel               { reason }
POST   /jobs/:id/rate                 { stars, onTime, asDescribed, wouldRebook, reasonCode? }
POST   /jobs/:id/dispute              { reasonCode, description, photoIds }

GET    /provider/offers               active offers + expiresAt
POST   /provider/offers/:id/accept
POST   /provider/offers/:id/decline
GET    /provider/leads                quote lane feed
POST   /provider/leads/:jobId/bid     { amountPaisa, etaNote }
POST   /provider/jobs/:id/check-in    { clientId, occurredAt, point }
POST   /provider/jobs/:id/complete    { clientId, beforePhotoIds, afterPhotoIds }
GET    /provider/credits              balance + paginated ledger
POST   /provider/topups               { amountNpr, method, reference, slipFileId }

POST   /admin/credits/adjust          { businessId, delta, reasonCode, note }
POST   /admin/topups/:id/approve
POST   /admin/jobs/:id/reassign       { businessId, reasonCode }
POST   /admin/disputes/:id/resolve    { outcome, creditMovements[] }
GET    /admin/queues/leakage
GET    /files/:id                     authenticated stream (§14.2)
GET    /healthz  /readyz
```

`POST /admin/credits/adjust` requires a reason code and writes through the ledger like any other mutation. **The most dangerous line of code you could write in this system is `UPDATE credit_accounts SET balance = ...` outside `CreditsService.apply()`. Ban it in review.**

---

## 21. Next.js layer

Next.js renders and proxies. It holds no business rules.

**Generated client.** Enable `@nestjs/swagger`; generate a typed client into `packages/contracts/generated` in CI. This is the main payoff of the split — do not skip it and hand-write fetch wrappers.

**Server Components must forward the cookie:**

```ts
// apps/web/src/lib/api-server.ts
import { cookies } from 'next/headers';

export async function apiServer<T>(path: string, init?: RequestInit): Promise<T> {
  const jar = await cookies();
  const res = await fetch(`${process.env.API_INTERNAL_URL}${path}`, {
    ...init,
    headers: { ...init?.headers, cookie: jar.toString() },
    cache: 'no-store',
  });
  if (res.status === 401) redirect('/login');
  if (!res.ok) throw new ApiError(res.status, await res.text());
  return res.json();
}
```

`API_INTERNAL_URL` points at the Docker service name (`http://api:3001`) so server-side calls never leave the host. Browser calls use public `api.yourdomain.com` with `credentials: 'include'`.

Client mutations use TanStack Query. The provider offer countdown is driven by `expiresAt` from the API — compute remaining time against the **server-provided timestamp**, never the client clock, and re-sync on every poll.

Next middleware does a cheap cookie-presence check for route protection only. Real authorisation is Nest's job.

---

## 22. Deployment

```yaml
services:
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile"]

  web:
    build: { context: ., dockerfile: docker/web.Dockerfile }
    environment: { API_INTERNAL_URL: "http://api:3001" }
    depends_on: [api]

  api:
    build: { context: ., dockerfile: docker/api.Dockerfile }
    depends_on: { db: { condition: service_healthy } }
    volumes: ["storage:/data/storage"]

  worker:
    build: { context: ., dockerfile: docker/worker.Dockerfile }
    depends_on: { db: { condition: service_healthy } }
    volumes: ["storage:/data/storage"]

  db:
    image: postgis/postgis:16-3.4
    volumes: ["pgdata:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U app"], interval: 5s, retries: 10 }

  migrate:
    build: { context: ., dockerfile: docker/api.Dockerfile }
    command: ["pnpm", "prisma", "migrate", "deploy"]   # advisory lock inside; runs once, exits
    depends_on: { db: { condition: service_healthy } }

  backup:
    image: postgres:16
    command: /scripts/backup.sh             # pg_dump → age-encrypted → hourly

volumes: { pgdata: {}, storage: {} }
```

```
# Caddyfile
app.yourdomain.com { reverse_proxy web:3000 }
api.yourdomain.com { reverse_proxy api:3001 }
```

**Images:** multi-stage, `pnpm deploy --filter` to prune the workspace, `node:22-alpine` runtime, non-root user. Web and API should land under 250 MB each.

**Migrations** run in a dedicated one-shot container. `prisma migrate deploy` takes a Postgres advisory lock itself, so `api` and `worker` can never race on startup — but that only holds if neither of them runs migrations, so keep `migrate deploy` out of both entrypoints.

**Image note:** Prisma needs its generated client and query engine binary in the runtime image. Run `prisma generate` in the build stage, copy `node_modules/.prisma` and `node_modules/@prisma/client` forward, and set `binaryTargets = ["native", "linux-musl-openssl-3.0.x"]` for `node:22-alpine`. Getting this wrong is the classic "works locally, `PrismaClientInitializationError` in prod" failure. The engine adds roughly 20 MB — the 250 MB image budget still holds.

**Deploy discipline:** both deployables ship from one commit SHA, always. Tag images with the SHA.

**Graceful shutdown (worker):** on `SIGTERM`, stop accepting new jobs, let in-flight handlers finish (30s grace), close the pool. A handler killed mid-transaction is recoverable thanks to idempotency keys — but only if pg-boss retries are actually configured.

**Backups are the single point of failure in a self-hosted Phase 1.** Hourly `pg_dump` encrypted with `age`, plus a nightly `rsync` of `STORAGE_ROOT` to a *different physical machine*. Then test a restore. An untested backup is not a backup, and with no managed database you have no safety net whatsoever.

---

## 23. Testing

| Layer | Approach |
|---|---|
| Domain (`packages/core`) | Vitest, pure, no DB — pricing, credit bands, state transitions, redaction |
| Service integration | Nest `Test.createTestingModule` against a real Postgres, transaction rollback per test |
| HTTP | Supertest against the Nest app with guards enabled, auth cookies via a test token issuer |
| Contract | Generated client types compile against live OpenAPI; **fail CI on drift** |
| E2E | Playwright against the full compose stack |

Override adapters in the testing module — `Notifier` → in-memory collector, `Clock` → controllable, `StorageAdapter` → tmpdir. This is the concrete payoff of Nest's DI.

**Must exist before launch:**

| Test | Asserts |
|---|---|
| Concurrent accept (20 parallel, 1 job) | Exactly one `ASSIGNED`, exactly one ledger charge, zero double-bookings |
| Idempotency replay | Same key applied 100× → one ledger row, correct balance |
| Ledger reconciliation | `balance == SUM(delta)` across a randomised 10k-mutation fuzz |
| Cascade expiry race | Offer expiring during an in-flight accept → accept wins, no double charge |
| Exclusion constraint | Overlapping assignment raises `23P01`, caught, clean error |
| Kathmandu offset | Surge windows resolve correctly at UTC+05:45 boundaries |
| Blind bid serialisation | Provider DTO contains no competitor amounts |
| EXIF strip | Photo with GPS → stored file has zero metadata |
| Strike accumulation | 3 strikes in 60 days → `QUOTE_ONLY`; expiry at day 61 restores `FULL` |
| Redaction | Nepali phone formats, spaced digits, wallet names all flagged |
| `isExclusionViolation` | A real overlapping insert against real Postgres is classified as `23P01`, not swallowed as unknown (§9.4) |
| Raw-in-transaction | A `$queryRaw ... for update` inside `txHost.run()` actually blocks a competing writer — proves the raw call is on the transaction connection, not the pool |
| Schema drift | `prisma migrate diff --exit-code` reports no difference between `schema.prisma` and the migration history |

---

## 24. Build order

| Sprint | Deliverable |
|---|---|
| 1 | Monorepo, Turborepo, Docker + Caddy (**including local `.localhost` domains**), Prisma + migrations (incl. the hand-written PostGIS / exclusion-constraint migration and the `migrate diff` drift gate), `PrismaService` + `TransactionHost`, Nest skeleton, Next skeleton |
| 2 | AuthModule: OTP, JWT dual-transport, refresh rotation, guards, `can()` policy layer. Next login wired end-to-end |
| 3 | CreditsModule: ledger, idempotency, admin adjust, reconciliation cron. **Ship before anything spends credits** |
| 4 | CatalogueModule + pricing/surge, address capture (MapLibre pin + landmark + ward), Next booking UI |
| 5 | JobsModule + AssignmentModule: cascade, accept/decline, exclusion constraint, concurrency tests. Worker process live |
| 6 | Provider panel: offers with countdown, roster, check-in/out, photo upload, offline queue |
| 7 | Admin console: verification queue, live job board, reassign, top-up approval |
| 8 | RatingsModule, disputes, strikes, QualityModule cron |
| 9 | BiddingModule: post, fan-out, blind bids, award |
| 10 | SMS outbox, SSE, leakage queue, OpenAPI client generation, hardening, backup restore drill |

Sprints 1–7 constitute a launchable Express-only pilot. **If the schedule slips, cut Sprint 9 (Quote lane) rather than Sprint 8** — a marketplace with no trust mechanics is more dangerous than one with a single lane.

---

## 25. Risks

| Risk | Mitigation |
|---|---|
| Single VPS is a single point of failure | Hourly encrypted off-box backups; documented 30-min restore runbook; accept the downtime risk at pilot scale |
| ID documents on local disk | Per-file AES-256-GCM, authenticated stream route, access logging, 90-day deletion |
| Credit ledger drift | Append-only + idempotency keys + nightly reconciliation with a loud alert |
| Double-booking under concurrency | GiST exclusion constraint, not application checks |
| Assignment cascade stalls | pg-boss retries + ops alert on `ASSIGNMENT_FAILED` + manual reassign in admin |
| SMS cost runaway | Outbox with retry caps and a hard daily ceiling |
| Kathmandu UTC+05:45 bugs | All date logic in `Asia/Kathmandu`, explicit boundary tests |
| Business logic leaks into `apps/web` | ESLint `no-restricted-imports`: `apps/web` may not import `packages/core` or `packages/db` |
| Cookie/CORS misconfiguration burning days | Solved in Sprint 1 with Caddy locally; never develop against bare `localhost` ports |
| Contract drift between web and API | Generate the client in CI from OpenAPI; fail the build on type mismatch |
| Two deployables drift in version | Deploy both from one commit SHA; tag images with the SHA |
| SSE breaks at 2 API instances | Documented in the runbook; `LISTEN/NOTIFY` is the Phase 2 fix |
| `@Transactional` silently skipped on intra-class calls | Documented convention + lint rule flagging `this.<method>()` on decorated methods |
| Migration to real payments (Phase 2) | `CreditsService.apply()` is the only mutation path — eSewa becomes one more `reason` and one more key convention. No refactor |
| Masked calling assumed by PRD but unavailable in Nepal | Flagged to product; Phase 1 is chat + SMS + ops-bridged calls |
