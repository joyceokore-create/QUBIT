-- QA plan C: KPI values per month and scope, and each tenant's own KPI bands.

CREATE TABLE "kpi_value" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kpi" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL,
    "scope_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "detail" TEXT NOT NULL DEFAULT '',
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "kpi_value_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "kpi_target" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kpi" TEXT NOT NULL,
    "green" DOUBLE PRECISION NOT NULL,
    "amber" DOUBLE PRECISION NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "kpi_target_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "kpi_value_tenant_id_month_kpi_scope_type_scope_id_key" ON "kpi_value"("tenant_id", "month", "kpi", "scope_type", "scope_id");
CREATE INDEX "kpi_value_tenant_id_month_idx" ON "kpi_value"("tenant_id", "month");
CREATE UNIQUE INDEX "kpi_target_tenant_id_kpi_key" ON "kpi_target"("tenant_id", "kpi");

ALTER TABLE "kpi_value" ADD CONSTRAINT "kpi_value_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kpi_target" ADD CONSTRAINT "kpi_target_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kpi_value', 'kpi_target'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%s ON %I', t, t);
    EXECUTE format('CREATE POLICY tenant_isolation_%s ON %I
                     USING (tenant_id = current_setting(''app.tenant_id'', true))
                     WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))', t, t);
  END LOOP;
END $$;
