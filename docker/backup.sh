#!/bin/sh
# Hourly encrypted database dump. Backups are the single point of failure in a
# self-hosted Phase 1 — there is no managed database underneath this (§22).
#
# Requires BACKUP_AGE_RECIPIENT (an age public key). The private key lives OFF this
# machine; a backup an attacker on the box can decrypt is not a backup.
set -eu

: "${POSTGRES_USER:=app}"
: "${POSTGRES_DB:=househelp}"
: "${PGHOST:=db}"
: "${BACKUP_DIR:=/backups}"
: "${BACKUP_INTERVAL_S:=3600}"
: "${BACKUP_KEEP:=168}"          # 7 days of hourly dumps
: "${BACKUP_AGE_RECIPIENT:?set BACKUP_AGE_RECIPIENT (age public key) in .env}"

command -v age >/dev/null 2>&1 || {
  echo "installing age" >&2
  apt-get update -qq && apt-get install -y -qq age >/dev/null
}

mkdir -p "$BACKUP_DIR"

dump_once() {
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  out="$BACKUP_DIR/househelp-$ts.sql.gz.age"

  PGPASSWORD="$POSTGRES_PASSWORD" pg_dump \
      -h "$PGHOST" -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
      --format=plain --no-owner \
    | gzip -9 \
    | age -r "$BACKUP_AGE_RECIPIENT" -o "$out.tmp"

  mv "$out.tmp" "$out"
  echo "backup written: $out ($(stat -c%s "$out") bytes)"

  # Retention: keep the newest $BACKUP_KEEP dumps.
  ls -1t "$BACKUP_DIR"/househelp-*.sql.gz.age 2>/dev/null \
    | tail -n +$((BACKUP_KEEP + 1)) \
    | xargs -r rm -f

  # Nightly: mirror STORAGE_ROOT to a DIFFERENT physical machine. An on-box copy
  # of the uploads dies with the box. Enable once the target host exists:
  #
  # rsync -az --delete /data/storage/ "$STORAGE_MIRROR_TARGET"
  #   e.g. STORAGE_MIRROR_TARGET=backup@other-host:/srv/househelp-storage/
}

while true; do
  dump_once || echo "BACKUP FAILED at $(date -u +%FT%TZ)" >&2
  sleep "$BACKUP_INTERVAL_S"
done
