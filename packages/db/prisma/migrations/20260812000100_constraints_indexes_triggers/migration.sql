-- DDL the Prisma DSL cannot express (TRD §6.1). It exists ONLY here.
-- `prisma migrate diff` ignores check constraints, GiST/exclusion constraints and
-- triggers, so this file will never show up as drift — and will never be regenerated
-- for you either. Edit it by hand, following the §6.1 --create-only workflow.

-- ─── domain check constraints (§6) ───────────────────────────
ALTER TABLE "users"
  ADD CONSTRAINT "users_role_check"
  CHECK ("role" IN ('CUSTOMER','PROVIDER_ADMIN','OPS','SUPERADMIN'));

ALTER TABLE "customer_profiles"
  ADD CONSTRAINT "customer_profiles_booking_privilege_check"
  CHECK ("booking_privilege" IN ('FULL','QUOTE_ONLY','SUSPENDED'));

ALTER TABLE "provider_businesses"
  ADD CONSTRAINT "provider_businesses_status_check"
  CHECK ("status" IN ('PENDING','ACTIVE','WARNED','EXPRESS_SUSPENDED','SUSPENDED'));

ALTER TABLE "workers"
  ADD CONSTRAINT "workers_gender_check"
  CHECK ("gender" IN ('F','M','OTHER'));

ALTER TABLE "services"
  ADD CONSTRAINT "services_lane_check"
  CHECK ("lane" IN ('EXPRESS','QUOTE','BOTH'));

-- Hard surge cap, PRD §5.1. The application caps too; this is the guarantee.
ALTER TABLE "price_rules"
  ADD CONSTRAINT "price_rules_multiplier_check"
  CHECK ("multiplier" BETWEEN 1.00 AND 1.50);

ALTER TABLE "price_rules"
  ADD CONSTRAINT "price_rules_hours_check"
  CHECK ("hour_start" >= 0 AND "hour_end" <= 24 AND "hour_start" < "hour_end");

ALTER TABLE "jobs"
  ADD CONSTRAINT "jobs_lane_check"
  CHECK ("lane" IN ('EXPRESS','QUOTE'));

ALTER TABLE "jobs"
  ADD CONSTRAINT "jobs_schedule_check"
  CHECK ("scheduled_end" > "scheduled_start");

ALTER TABLE "job_events"
  ADD CONSTRAINT "job_events_actor_type_check"
  CHECK ("actor_type" IN ('CUSTOMER','PROVIDER','OPS','SYSTEM'));

ALTER TABLE "assignment_attempts"
  ADD CONSTRAINT "assignment_attempts_status_check"
  CHECK ("status" IN ('QUEUED','OFFERED','ACCEPTED','DECLINED','EXPIRED','VOID'));

ALTER TABLE "bids"
  ADD CONSTRAINT "bids_status_check"
  CHECK ("status" IN ('ACTIVE','WON','LOST','WITHDRAWN'));

ALTER TABLE "bids"
  ADD CONSTRAINT "bids_amount_check"
  CHECK ("amount_paisa" > 0);

ALTER TABLE "strikes"
  ADD CONSTRAINT "strikes_subject_type_check"
  CHECK ("subject_type" IN ('CUSTOMER','BUSINESS'));

ALTER TABLE "ratings"
  ADD CONSTRAINT "ratings_direction_check"
  CHECK ("direction" IN ('C2P','P2C'));

ALTER TABLE "ratings"
  ADD CONSTRAINT "ratings_stars_check"
  CHECK ("stars" BETWEEN 1 AND 5);

-- reason_code is required when the rating is poor (§13)
ALTER TABLE "ratings"
  ADD CONSTRAINT "ratings_reason_code_required_check"
  CHECK ("stars" > 3 OR "reason_code" IS NOT NULL);

ALTER TABLE "job_check_ins"
  ADD CONSTRAINT "job_check_ins_type_check"
  CHECK ("type" IN ('CHECK_IN','CHECK_OUT'));

ALTER TABLE "stored_files"
  ADD CONSTRAINT "stored_files_kind_check"
  CHECK ("kind" IN ('ID_DOC','WORKER_PHOTO','JOB_BEFORE','JOB_AFTER','TOPUP_SLIP'));

ALTER TABLE "topup_requests"
  ADD CONSTRAINT "topup_requests_method_check"
  CHECK ("method" IN ('BANK','ESEWA_MANUAL'));

ALTER TABLE "topup_requests"
  ADD CONSTRAINT "topup_requests_status_check"
  CHECK ("status" IN ('PENDING','APPROVED','REJECTED'));

ALTER TABLE "sms_outbox"
  ADD CONSTRAINT "sms_outbox_status_check"
  CHECK ("status" IN ('PENDING','SENT','FAILED'));

-- ─── credits (§8) ────────────────────────────────────────────
ALTER TABLE "credit_accounts"
  ADD CONSTRAINT "credit_accounts_billing_mode_check"
  CHECK ("billing_mode" IN ('PREPAID','POSTPAID'));

-- Prepaid floors at 0, postpaid at -credit_limit. The application checks this too;
-- the constraint is what actually makes an overdraft impossible.
ALTER TABLE "credit_accounts"
  ADD CONSTRAINT "balance_floor" CHECK ("balance" >= -"credit_limit");

-- Invariant 1: the ledger is append-only. Nothing, including a superuser typo in
-- psql, may rewrite history. Corrections are new rows with a compensating delta.
CREATE OR REPLACE FUNCTION credit_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'credit_ledger is append-only (attempted %)', TG_OP
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER credit_ledger_no_update_or_delete
  BEFORE UPDATE OR DELETE ON "credit_ledger"
  FOR EACH ROW EXECUTE FUNCTION credit_ledger_append_only();

-- job_events is the audit log and dispute evidence (§5). Same rule.
CREATE OR REPLACE FUNCTION job_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'job_events is append-only (attempted %)', TG_OP
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER job_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON "job_events"
  FOR EACH ROW EXECUTE FUNCTION job_events_append_only();

-- ─── double-booking prevention (§6, §9.4) ────────────────────
-- Two concurrent transactions can both pass an application-level "is this worker
-- free?" check. This constraint is what makes the second write fail — with 23P01,
-- which packages/db/src/pg-errors.ts classifies and the accept path catches.
ALTER TABLE "jobs" ADD CONSTRAINT "no_worker_overlap"
  EXCLUDE USING gist (
    "assigned_worker_id" WITH =,
    tstzrange("scheduled_start", "scheduled_end", '[)') WITH &&
  ) WHERE ("status" IN ('ASSIGNED','EN_ROUTE','IN_PROGRESS'));

-- ─── geospatial indexes (§9.1 ranking) ───────────────────────
CREATE INDEX "jobs_geo_idx" ON "jobs" USING gist ("address_point");
CREATE INDEX "provider_businesses_geo_idx" ON "provider_businesses" USING gist ("base_point");
CREATE INDEX "job_check_ins_geo_idx" ON "job_check_ins" USING gist ("point");

-- Cascade sweeps scan for live offers by expiry; keep it a partial index.
CREATE INDEX "assignment_attempts_offered_expiry_idx"
  ON "assignment_attempts" ("expires_at")
  WHERE "status" = 'OFFERED';

-- The no-show sweep (§12) walks live jobs by scheduled_start.
CREATE INDEX "jobs_live_sched_idx"
  ON "jobs" ("scheduled_start")
  WHERE "status" IN ('ASSIGNED','EN_ROUTE');
