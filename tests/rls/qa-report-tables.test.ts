// @vitest-environment node
// QA plan B1 — the monthly QA tables are tenant-isolated (FORCE RLS), and only Head of QA
// (and Super Admin) holds qa_report:write.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { can } from "@/lib/rbac";
import { withTenant } from "@/lib/tenant";
import { CATALOGUE_PERMISSIONS } from "@/lib/catalogue";

describe("QA report tables", () => {
  let rbId: string;
  let dbId: string;
  let projectId: string;
  let reportId: string;

  beforeAll(async () => {
    const [rb, db] = await Promise.all([prisma.tenant.findUnique({ where: { slug: "riverbank" } }), prisma.tenant.findUnique({ where: { slug: "demo-b" } })]);
    if (!rb || !db) throw new Error("Seed required.");
    rbId = rb.id;
    dbId = db.id;
    const seed = { tenantId: rbId, userId: "seed" };
    projectId = (await withTenant(seed, (tx) => tx.project.create({ data: { tenantId: rbId, code: "QAT-1", name: "QA tables", type: "Project", priority: "Med", status: "OnTrack" }, select: { id: true } }))).id;
    reportId = await withTenant(seed, async (tx) => {
      const r = await tx.qaReport.create({ data: { tenantId: rbId, month: "2025-01", fileName: "qa.docx", format: "docx", sizeBytes: 1, sha256: "x", fileData: "" }, select: { id: true } });
      const p = await tx.qaProjectReport.create({ data: { tenantId: rbId, qaReportId: r.id, projectId, month: "2025-01", qaRag: "Red" }, select: { id: true } });
      await tx.qaConflict.create({ data: { tenantId: rbId, qaProjectReportId: p.id, projectId, month: "2025-01", kind: "rag", qaValue: "Red", pmValue: "Green" } });
      return r.id;
    });
  });

  afterAll(async () => {
    await withTenant({ tenantId: rbId, userId: "seed" }, async (tx) => {
      await tx.qaReport.deleteMany({ where: { id: reportId } });
      await tx.project.deleteMany({ where: { id: projectId } });
    });
    await prisma.$disconnect();
  });

  it("another tenant sees none of it, and can't write into this tenant", async () => {
    const other = { tenantId: dbId, userId: "seed" };
    await withTenant(other, async (tx) => {
      expect(await tx.qaReport.count({ where: { id: reportId } })).toBe(0);
      expect(await tx.qaProjectReport.count({ where: { projectId } })).toBe(0);
      expect(await tx.qaConflict.count({ where: { projectId } })).toBe(0);
    });
    await expect(withTenant(other, (tx) => tx.qaReport.create({ data: { tenantId: rbId, month: "2025-01", fileName: "x", format: "docx", sizeBytes: 1, sha256: "y", fileData: "" } }))).rejects.toThrow();
    expect(await withTenant({ tenantId: rbId, userId: "seed" }, (tx) => tx.qaConflict.count({ where: { projectId } }))).toBe(1);
  });

  it("qa_report:write is Head of QA's (and Super Admin's), not a PM's or a Head of Projects'", () => {
    expect(CATALOGUE_PERMISSIONS.some((p) => p.code === "qa_report:write")).toBe(true);
    expect(can({ tenantId: "t", userId: "u", roles: ["HeadOfQA"] }, "qa_report:write")).toBe(true);
    expect(can({ tenantId: "t", userId: "u", roles: ["PlatformSuperAdmin"] }, "qa_report:write")).toBe(true);
    expect(can({ tenantId: "t", userId: "u", roles: ["ProjectManager"] }, "qa_report:write")).toBe(false);
    expect(can({ tenantId: "t", userId: "u", roles: ["HeadOfProjects"] }, "qa_report:write")).toBe(false);
  });
});
