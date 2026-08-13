-- CreateTable
CREATE TABLE "saved_addresses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "point" geography(Point, 4326) NOT NULL,
    "landmark" TEXT NOT NULL,
    "ward" TEXT NOT NULL,

    CONSTRAINT "saved_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "cadence" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_at_local" TEXT NOT NULL,
    "locked_price_paisa" BIGINT NOT NULL,
    "address_point" geography(Point, 4326) NOT NULL,
    "landmark" TEXT NOT NULL,
    "ward" TEXT NOT NULL,
    "requires_female_worker" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "next_run_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sos_alerts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "raised_by_user_id" UUID NOT NULL,
    "job_id" UUID,
    "note" TEXT,
    "point" geography(Point, 4326),
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "handled_by" UUID,
    "handled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sos_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_replies" (
    "rating_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_replies_pkey" PRIMARY KEY ("rating_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "saved_addresses_user_id_label_key" ON "saved_addresses"("user_id", "label");

-- CreateIndex
CREATE INDEX "subscriptions_active_next_run_at_idx" ON "subscriptions"("active", "next_run_at");

-- CreateIndex
CREATE INDEX "sos_alerts_status_created_at_idx" ON "sos_alerts"("status", "created_at");

-- AddForeignKey
ALTER TABLE "saved_addresses" ADD CONSTRAINT "saved_addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sos_alerts" ADD CONSTRAINT "sos_alerts_raised_by_user_id_fkey" FOREIGN KEY ("raised_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sos_alerts" ADD CONSTRAINT "sos_alerts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_replies" ADD CONSTRAINT "review_replies_rating_id_fkey" FOREIGN KEY ("rating_id") REFERENCES "ratings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Geo indexes: declared in schema.prisma only so `migrate diff` will not drop them.
CREATE INDEX "saved_addresses_geo_idx" ON "saved_addresses" USING gist ("point");
CREATE INDEX "subscriptions_geo_idx" ON "subscriptions" USING gist ("address_point");
CREATE INDEX "sos_alerts_geo_idx" ON "sos_alerts" USING gist ("point");

-- Value checks. The application must never be the only thing standing between a
-- typo and a corrupt row (§6).
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_cadence_ck"
  CHECK (cadence IN ('WEEKLY','BIWEEKLY'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_weekday_ck"
  CHECK (weekday BETWEEN 0 AND 6);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_ck"
  CHECK (locked_price_paisa > 0);
ALTER TABLE "sos_alerts" ADD CONSTRAINT "sos_alerts_status_ck"
  CHECK (status IN ('OPEN','ACKNOWLEDGED','CLOSED'));
