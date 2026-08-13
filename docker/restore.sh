#!/bin/sh
# Restore drill. An untested backup is not a backup (§22) — run this against a
# scratch database on a schedule, not for the first time during an incident.
#
#   docker compose run --rm \
#     -e AGE_IDENTITY_FILE=/run/secrets/age.key \
#     backup /scripts/restore.sh /backups/househelp-20260812T000000Z.sql.gz.age househelp_restore_test
set -eu

ARCHIVE="${1:?usage: restore.sh <archive.sql.gz.age> [target_db]}"
TARGET_DB="${2:-househelp_restore_test}"

: "${POSTGRES_USER:=app}"
: "${PGHOST:=db}"
: "${AGE_IDENTITY_FILE:?mount the age private key and set AGE_IDENTITY_FILE}"

export PGPASSWORD="$POSTGRES_PASSWORD"

echo "restoring $ARCHIVE into $TARGET_DB on $PGHOST"

psql -h "$PGHOST" -U "$POSTGRES_USER" -d postgres \
  -c "drop database if exists \"$TARGET_DB\";" \
  -c "create database \"$TARGET_DB\";"

age -d -i "$AGE_IDENTITY_FILE" "$ARCHIVE" \
  | gunzip \
  | psql -h "$PGHOST" -U "$POSTGRES_USER" -d "$TARGET_DB" -v ON_ERROR_STOP=1

# Smoke-check the two things a broken restore silently loses.
psql -h "$PGHOST" -U "$POSTGRES_USER" -d "$TARGET_DB" -v ON_ERROR_STOP=1 <<'SQL'
select 'jobs rows: ' || count(*) from jobs;
select 'ledger rows: ' || count(*) from credit_ledger;
-- The exclusion constraint must survive the round trip, or double-booking is back.
select case when count(*) = 1 then 'no_worker_overlap: present'
            else 'no_worker_overlap: MISSING' end
  from pg_constraint where conname = 'no_worker_overlap';
-- Balances must equal the ledger (§8 invariant 4).
select case when count(*) = 0 then 'ledger reconciles'
            else 'LEDGER DRIFT on ' || count(*) || ' accounts' end
  from (
    select a.business_id
      from credit_accounts a
      left join credit_ledger l on l.business_id = a.business_id
     group by a.business_id, a.balance
    having a.balance <> coalesce(sum(l.delta), 0)
  ) drift;
SQL

echo "restore drill complete"
