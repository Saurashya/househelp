# Runbook

## Local development

```bash
cp .env.example .env                       # fill FILE_ENC_KEY: openssl rand -base64 32
docker compose -f docker-compose.local.yml up -d
pnpm install
DATABASE_URL=postgresql://app:app@localhost:5433/househelp pnpm db:migrate
pnpm dev                                    # web :3000, api :3001, worker
```

Then use **https://app.localhost** and **https://api.localhost**, never
`localhost:3000`. Cookie domains do not work across bare ports, and the whole auth
flow depends on the shared `.localhost` parent (§15).

Trust Caddy's local CA once, or the browser will block the API call:

```bash
docker compose -f docker-compose.local.yml cp \
  caddy:/data/caddy/pki/authorities/local/root.crt /tmp/caddy-root.crt
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain /tmp/caddy-root.crt   # macOS
```

## Migrations

```bash
# normal change
pnpm --filter @househelp/db exec prisma migrate dev -n add_something

# DDL Prisma cannot generate (PostGIS, exclusion constraints, triggers)
pnpm --filter @househelp/db exec prisma migrate dev --create-only -n add_something
#   → hand-write the SQL, then:
pnpm --filter @househelp/db exec prisma migrate dev

# drift gate — must pass in CI
SHADOW_DATABASE_URL=postgresql://app:app@localhost:5434/househelp_shadow pnpm db:drift
```

Never `prisma db push`. It silently drops the hand-written constraints, including
the one that makes double-booking impossible.

## Deploy

```bash
SHA=$(git rev-parse --short HEAD)
docker compose build
docker compose up -d
```

Both deployables ship from **one commit SHA, always** — tag images with it. A web
build talking to an older API is the drift this rule exists to prevent.

Migrations run only in the one-shot `migrate` service. `prisma migrate deploy` takes
its own Postgres advisory lock, so `api` and `worker` can never race — but that only
holds because neither of them runs migrations at startup. Keep it that way.

## Restore drill

Do this on a schedule. An untested backup is not a backup, and with no managed
database there is no safety net underneath.

```bash
docker compose run --rm \
  -e AGE_IDENTITY_FILE=/run/secrets/age.key \
  -v /path/to/age.key:/run/secrets/age.key:ro \
  backup /scripts/restore.sh /backups/househelp-<ts>.sql.gz.age househelp_restore_test
```

The script asserts the row counts, that `no_worker_overlap` survived, and that every
balance still equals `SUM(delta)`.

The age **private key must not live on this machine**. Backups are also useless if
they only exist on the box they protect — set `STORAGE_MIRROR_TARGET` and enable the
nightly `rsync` in `backup.sh` as soon as a second host exists.

## Gotchas worth remembering

- **SSE works only with one API instance.** `JobEventsService` publishes to an
  in-process RxJS Subject (§17). The day a second instance appears, job status
  streams silently go half-blind for half the users. The fix is Postgres
  `LISTEN/NOTIFY` fan-out — a Phase 2 job, not a Phase 1 one.
- **Prisma's query engine must be in the runtime image.** `prisma generate` runs in
  the build stage and `node_modules/.prisma` plus `@prisma/client` are copied
  forward, with `binaryTargets` including `linux-musl-openssl-3.0.x` for alpine.
  Getting this wrong looks like "works locally, `PrismaClientInitializationError` in
  prod".
- **`STORAGE_ROOT` is a separate volume** mounted by both `api` and `worker`, so a
  rebuild cannot wipe uploads.
