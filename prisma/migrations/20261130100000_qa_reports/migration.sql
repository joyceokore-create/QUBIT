-- QA plan B1: monthly QA reports, QA's view per project and month, and QA/PM conflicts.

-- CreateTable
CREATE TABLE "qa_report" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "uploaded_by_id" TEXT,
    "prepared_by" TEXT,
    "as_at" TEXT,
    "file_name" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "file_data" TEXT NOT NULL,
    "extractor" TEXT NOT NULL DEFAULT 'rules',
    "extractor_run_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'previewed',
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "qa_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_project_report" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "qa_report_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "qa_rag" TEXT,
    "qa_rag_raw" TEXT NOT NULL DEFAULT '',
    "dimensions" JSONB NOT NULL DEFAULT '[]',
    "environments" JSONB NOT NULL DEFAULT '[]',
    "issues" JSONB NOT NULL DEFAULT '{}',
    "coverage" JSONB NOT NULL DEFAULT '{}',
    "blocked" JSONB NOT NULL DEFAULT '{}',
    "areas" JSONB NOT NULL DEFAULT '[]',
    "areas_note" TEXT NOT NULL DEFAULT '',
    "focus_next" TEXT NOT NULL DEFAULT '',
    "achievements" JSONB NOT NULL DEFAULT '[]',
    "risks" JSONB NOT NULL DEFAULT '[]',
    "plan" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "qa_project_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_conflict" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "qa_project_report_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "qa_value" TEXT NOT NULL,
    "pm_value" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'open',
    "pm_response" TEXT,
    "responded_by_id" TEXT,
    "responded_at" TIMESTAMP(3),
    "closed_by_id" TEXT,
    "closed_at" TIMESTAMP(3),
    "close_note" TEXT,
    "nudged_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "qa_conflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "qa_report_tenant_id_month_idx" ON "qa_report"("tenant_id", "month");
CREATE INDEX "qa_report_tenant_id_status_created_at_idx" ON "qa_report"("tenant_id", "status", "created_at");
CREATE UNIQUE INDEX "qa_project_report_tenant_id_project_id_month_key" ON "qa_project_report"("tenant_id", "project_id", "month");
CREATE INDEX "qa_project_report_tenant_id_month_idx" ON "qa_project_report"("tenant_id", "month");
CREATE UNIQUE INDEX "qa_conflict_qa_project_report_id_kind_key" ON "qa_conflict"("qa_project_report_id", "kind");
CREATE INDEX "qa_conflict_tenant_id_state_month_idx" ON "qa_conflict"("tenant_id", "state", "month");
CREATE INDEX "qa_conflict_tenant_id_project_id_idx" ON "qa_conflict"("tenant_id", "project_id");

-- AddForeignKey
ALTER TABLE "qa_report" ADD CONSTRAINT "qa_report_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qa_project_report" ADD CONSTRAINT "qa_project_report_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qa_project_report" ADD CONSTRAINT "qa_project_report_qa_report_id_fkey" FOREIGN KEY ("qa_report_id") REFERENCES "qa_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "qa_project_report" ADD CONSTRAINT "qa_project_report_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "qa_conflict" ADD CONSTRAINT "qa_conflict_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qa_conflict" ADD CONSTRAINT "qa_conflict_qa_project_report_id_fkey" FOREIGN KEY ("qa_project_report_id") REFERENCES "qa_project_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "qa_conflict" ADD CONSTRAINT "qa_conflict_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation (FORCE RLS), as every tenant table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['qa_report', 'qa_project_report', 'qa_conflict'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%s ON %I', t, t);
    EXECUTE format('CREATE POLICY tenant_isolation_%s ON %I
                     USING (tenant_id = current_setting(''app.tenant_id'', true))
                     WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))', t, t);
  END LOOP;
END $$;
