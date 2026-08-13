-- Phase 1 baseline. Mirrors TRD v1.0 §6 and packages/db/prisma/schema.prisma.
-- Anything the Prisma DSL cannot express lives in the next migration.

-- ─── extensions ──────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "postgis";
CREATE EXTENSION IF NOT EXISTS "btree_gist";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ─── identity ────────────────────────────────────────────────
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "phone_e164" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "users_phone_e164_key" ON "users"("phone_e164");

CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

CREATE TABLE "otp_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "phone_e164" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_codes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "otp_codes_phone_e164_created_at_idx" ON "otp_codes"("phone_e164", "created_at" DESC);

CREATE TABLE "customer_profiles" (
    "user_id" UUID NOT NULL,
    "id_doc_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "booking_privilege" TEXT NOT NULL DEFAULT 'FULL',

    CONSTRAINT "customer_profiles_pkey" PRIMARY KEY ("user_id")
);

CREATE TABLE "provider_businesses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_name" TEXT NOT NULL,
    "pan" TEXT NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "base_point" geography(Point, 4326) NOT NULL,
    "service_radius_m" INTEGER NOT NULL DEFAULT 8000,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "express_suspended_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_businesses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "provider_businesses_pan_key" ON "provider_businesses"("pan");

CREATE TABLE "workers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_initial" CHAR(1) NOT NULL,
    "gender" TEXT,
    "photo_file_id" UUID,
    "id_number_enc" BYTEA,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "workers_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "workers_business_id_active_idx" ON "workers"("business_id", "active");

-- ─── catalogue & pricing ─────────────────────────────────────
CREATE TABLE "services" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "category" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "base_price_paisa" BIGINT NOT NULL,
    "duration_min" INTEGER NOT NULL,
    "lane" TEXT NOT NULL DEFAULT 'BOTH',
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "services_category_active_idx" ON "services"("category", "active");

CREATE TABLE "business_services" (
    "business_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,

    CONSTRAINT "business_services_pkey" PRIMARY KEY ("business_id","service_id")
);

CREATE TABLE "price_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "service_id" UUID,
    "label" TEXT NOT NULL,
    "multiplier" DECIMAL(4,2) NOT NULL,
    "active_range" tstzrange NOT NULL,
    "dow_mask" INTEGER NOT NULL DEFAULT 127,
    "hour_start" INTEGER NOT NULL DEFAULT 0,
    "hour_end" INTEGER NOT NULL DEFAULT 24,
    "priority" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "price_rules_pkey" PRIMARY KEY ("id")
);

-- ─── jobs ────────────────────────────────────────────────────
CREATE TABLE "jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "lane" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "service_id" UUID,
    "category" TEXT NOT NULL,
    "address_point" geography(Point, 4326) NOT NULL,
    "landmark" TEXT NOT NULL,
    "ward" TEXT NOT NULL,
    "requires_female_worker" BOOLEAN NOT NULL DEFAULT false,
    "scheduled_start" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_end" TIMESTAMPTZ(6) NOT NULL,
    "price_snapshot" JSONB NOT NULL,
    "agreed_price_paisa" BIGINT,
    "assigned_business_id" UUID,
    "assigned_worker_id" UUID,
    "credit_cost" INTEGER,
    "bidding_closes_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "jobs_status_sched_idx" ON "jobs"("status", "scheduled_start");

CREATE TABLE "job_events" (
    "id" BIGSERIAL NOT NULL,
    "job_id" UUID NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_id" UUID,
    "reason_code" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "job_events_job_id_created_at_idx" ON "job_events"("job_id", "created_at");

-- ─── assignment cascade ──────────────────────────────────────
CREATE TABLE "assignment_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "score" DECIMAL(6,4) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "offered_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "responded_at" TIMESTAMPTZ(6),

    CONSTRAINT "assignment_attempts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "assignment_attempts_job_id_position_key" ON "assignment_attempts"("job_id", "position");
CREATE INDEX "assignment_attempts_business_id_status_idx" ON "assignment_attempts"("business_id", "status");

CREATE TABLE "ranking_weights" (
    "key" TEXT NOT NULL,
    "value" DECIMAL(6,4) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ranking_weights_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "blocklist" (
    "customer_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blocklist_pkey" PRIMARY KEY ("customer_id","business_id")
);

-- ─── bids ────────────────────────────────────────────────────
CREATE TABLE "bids" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "eta_note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bids_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "bids_job_id_business_id_key" ON "bids"("job_id", "business_id");

-- ─── credits ─────────────────────────────────────────────────
CREATE TABLE "credit_accounts" (
    "business_id" UUID NOT NULL,
    "billing_mode" TEXT NOT NULL DEFAULT 'PREPAID',
    "balance" INTEGER NOT NULL DEFAULT 0,
    "credit_limit" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_accounts_pkey" PRIMARY KEY ("business_id")
);

CREATE TABLE "credit_ledger" (
    "id" BIGSERIAL NOT NULL,
    "business_id" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "job_id" UUID,
    "actor_user_id" UUID,
    "note" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_ledger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "credit_ledger_idempotency_key_key" ON "credit_ledger"("idempotency_key");
CREATE INDEX "credit_ledger_business_id_created_at_idx" ON "credit_ledger"("business_id", "created_at" DESC);

CREATE TABLE "topup_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "amount_npr" INTEGER NOT NULL,
    "credits" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "slip_file_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewed_by" UUID,
    "review_note" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "topup_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "topup_requests_method_reference_key" ON "topup_requests"("method", "reference");

-- ─── strikes ─────────────────────────────────────────────────
CREATE TABLE "strikes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "reason_code" TEXT NOT NULL,
    "job_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "strikes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "strikes_lookup" ON "strikes"("subject_type", "subject_id", "created_at" DESC);

-- ─── ratings & quality ───────────────────────────────────────
CREATE TABLE "ratings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" UUID NOT NULL,
    "direction" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "on_time" BOOLEAN,
    "as_described" BOOLEAN,
    "would_rebook" BOOLEAN,
    "reason_code" TEXT,
    "comment" TEXT,
    "visible_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ratings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ratings_job_id_direction_key" ON "ratings"("job_id", "direction");

CREATE TABLE "provider_quality_scores" (
    "business_id" UUID NOT NULL,
    "composite" DECIMAL(6,4) NOT NULL,
    "rebook_rate" DECIMAL(6,4),
    "acceptance_rate" DECIMAL(6,4),
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_quality_scores_pkey" PRIMARY KEY ("business_id")
);

CREATE TABLE "disputes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" UUID NOT NULL,
    "raised_by" UUID NOT NULL,
    "reason_code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "outcome" TEXT,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "disputes_status_created_at_idx" ON "disputes"("status", "created_at");

-- ─── check-in / offline queue ────────────────────────────────
CREATE TABLE "job_check_ins" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "server_received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "point" geography(Point, 4326),

    CONSTRAINT "job_check_ins_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "job_check_ins_client_id_key" ON "job_check_ins"("client_id");
CREATE INDEX "job_check_ins_job_id_type_idx" ON "job_check_ins"("job_id", "type");

-- ─── chat ────────────────────────────────────────────────────
CREATE TABLE "chat_messages" (
    "id" BIGSERIAL NOT NULL,
    "job_id" UUID NOT NULL,
    "sender_user_id" UUID NOT NULL,
    "body_raw" TEXT NOT NULL,
    "body_display" TEXT NOT NULL,
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "chat_messages_job_id_created_at_idx" ON "chat_messages"("job_id", "created_at");

-- ─── files ───────────────────────────────────────────────────
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" TEXT NOT NULL,
    "rel_path" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "encrypted" BOOLEAN NOT NULL DEFAULT false,
    "owner_user_id" UUID,
    "job_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stored_files_kind_created_at_idx" ON "stored_files"("kind", "created_at");

CREATE TABLE "file_access_log" (
    "id" BIGSERIAL NOT NULL,
    "file_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "ip" INET,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_access_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "file_access_log_file_id_created_at_idx" ON "file_access_log"("file_id", "created_at");

-- ─── notifications ───────────────────────────────────────────
CREATE TABLE "sms_templates" (
    "key" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_templates_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "sms_outbox" (
    "id" BIGSERIAL NOT NULL,
    "to_e164" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "vars" JSONB NOT NULL DEFAULT '{}',
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_outbox_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sms_outbox_status_created_at_idx" ON "sms_outbox"("status", "created_at");
CREATE INDEX "sms_outbox_to_e164_created_at_idx" ON "sms_outbox"("to_e164", "created_at");

-- ─── foreign keys ────────────────────────────────────────────
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_profiles" ADD CONSTRAINT "customer_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_profiles" ADD CONSTRAINT "customer_profiles_id_doc_id_fkey" FOREIGN KEY ("id_doc_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "provider_businesses" ADD CONSTRAINT "provider_businesses_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workers" ADD CONSTRAINT "workers_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workers" ADD CONSTRAINT "workers_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "business_services" ADD CONSTRAINT "business_services_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "business_services" ADD CONSTRAINT "business_services_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_assigned_business_id_fkey" FOREIGN KEY ("assigned_business_id") REFERENCES "provider_businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_assigned_worker_id_fkey" FOREIGN KEY ("assigned_worker_id") REFERENCES "workers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "job_events" ADD CONSTRAINT "job_events_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assignment_attempts" ADD CONSTRAINT "assignment_attempts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assignment_attempts" ADD CONSTRAINT "assignment_attempts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "blocklist" ADD CONSTRAINT "blocklist_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bids" ADD CONSTRAINT "bids_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bids" ADD CONSTRAINT "bids_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_accounts" ADD CONSTRAINT "credit_accounts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "topup_requests" ADD CONSTRAINT "topup_requests_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "topup_requests" ADD CONSTRAINT "topup_requests_slip_file_id_fkey" FOREIGN KEY ("slip_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "provider_quality_scores" ADD CONSTRAINT "provider_quality_scores_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "provider_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "job_check_ins" ADD CONSTRAINT "job_check_ins_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_user_id_fkey" FOREIGN KEY ("sender_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "file_access_log" ADD CONSTRAINT "file_access_log_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "file_access_log" ADD CONSTRAINT "file_access_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
