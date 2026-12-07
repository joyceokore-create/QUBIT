// @vitest-environment node
// QA plan B2 — the monthly QA report: only qa_report:write previews and confirms; a file the
// rules can't read (and no Lumi) previews empty with a reason; confirming writes QA's view per
// project for the month, replaces an earlier one (audited), never touches the project; the
// upload must be the confirmer's own; nothing crosses a tenant.
import { deflateRawSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { withTenant, type TenantContext } from "@/lib/tenant";
import { confirmQaReport, getQaMonth, previewQaReport, QaReportError, shortNameMatch, type QaProjectInputT } from "@/server/qa-reports";
import { purgeStaleQaReports } from "@/server/jobs/status-upload-retention";
import { createUsers, cleanupFixtureUsers } from "./_users";

// A past month no real upload uses, so a QA report confirmed on a dev database can't shadow the fixture.
const NOW = new Date("2026-11-27T10:00:00Z");

/** A minimal Word file (prose only) — not the QA layout. */
function docx(text: string): Buffer {
  const raw = Buffer.from(`<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  const data = deflateRawSync(raw);
  const name = Buffer.from("word/document.xml");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(data.length, 20);
  cen.writeUInt32LE(raw.length, 24);
  cen.writeUInt16LE(name.length, 28);
  const cenBuf = Buffer.concat([cen, name]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cenBuf.length, 12);
  eocd.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, cenBuf, eocd]);
}

const view = (projectId: string, rag: "Green" | "Amber" | "Red" | null): QaProjectInputT => ({
  projectId,
  description: "Payments gateway",
  rag,
  overallRaw: rag ?? "[TBC]",
  dimensions: [{ name: "Schedule", raw: "Red", rag: "Red" }],
  environments: [{ name: "UAT", value: "In progress" }],
  issues: { total: 40, raisedText: "4 raised this month", open: 6, openText: "2 Critical, 4 Major", severities: { critical: 2, major: 4 } },
  coverage: { label: "Tests covered", pct: 80, detail: "40 of 50" },
  blocked: { count: 1, detail: "Test data" },
  areas: [{ area: "Payments", lastMonth: "60%", thisMonth: "80%" }],
  areasNote: "",
  focusNext: "Close the critical defects.",
  achievements: ["SIT exit"],
  risks: ["UAT slipping"],
  plan: ["Start UAT 2"],
});

describe("monthly QA report — preview and confirm", () => {
  let rbId: string;
  let dbId: string;
  let qa: TenantContext;
  let qa2: TenantContext;
  let pm: TenantContext;
  let alpha: string;
  let foreign: string;
  const users: string[] = [];

  beforeAll(async () => {
    const [rb, db] = await Promise.all([prisma.tenant.findUnique({ where: { slug: "riverbank" } }), prisma.tenant.findUnique({ where: { slug: "demo-b" } })]);
    if (!rb || !db) throw new Error("Seed required.");
    rbId = rb.id;
    dbId = db.id;
    const [a, b, c] = await createUsers(rbId, 3, "qar");
    users.push(a.id, b.id, c.id);
    qa = { tenantId: rbId, userId: a.id, roles: ["HeadOfQA"] };
    qa2 = { tenantId: rbId, userId: b.id, roles: ["HeadOfQA"] };
    pm = { tenantId: rbId, userId: c.id, roles: ["ProjectManager"] };
    alpha = (await withTenant(qa, (tx) => tx.project.create({ data: { tenantId: rbId, code: "QAR-A", name: "QA Alpha", type: "Project", priority: "Med", status: "OnTrack", leadUserId: pm.userId }, select: { id: true } }))).id;
    foreign = (await withTenant({ tenantId: dbId, userId: "seed" }, (tx) => tx.project.create({ data: { tenantId: dbId, code: "QAR-X", name: "QA Foreign", type: "Project", priority: "Med", status: "OnTrack" }, select: { id: true } }))).id;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await withTenant(qa, async (tx) => {
      await tx.qaReport.deleteMany({ where: { uploadedById: { in: users } } });
      await tx.domainEvent.deleteMany({ where: { type: "qa_report.confirmed", actorId: { in: users } } }).catch(() => undefined);
      await tx.auditLog.deleteMany({ where: { actorId: { in: users } } });
      await tx.project.deleteMany({ where: { id: alpha } });
    });
    await withTenant({ tenantId: dbId, userId: "seed" }, (tx) => tx.project.deleteMany({ where: { id: foreign } }));
    await cleanupFixtureUsers(rbId);
    await prisma.$disconnect();
  });

  const disconnectLumi = () => {
    for (const k of ["LUMI_BASE_URL", "LUMI_CLIENT_ID", "LUMI_CLIENT_SECRET"]) vi.stubEnv(k, "");
  };

  it("only qa_report:write previews or confirms", async () => {
    await expect(previewQaReport(pm, docx("x"), "qa.docx", { month: "2025-06" }, NOW)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(confirmQaReport(pm, { qaReportId: "00000000-0000-4000-8000-000000000000", projects: [view(alpha, "Red")] }, NOW)).rejects.toBeInstanceOf(QaReportError);
  });

  it("refuses a future month", async () => {
    await expect(previewQaReport(qa, docx("x"), "qa.docx", { month: "2027-01" }, NOW)).rejects.toMatchObject({ code: "BAD_MONTH" });
  });

  it("a file in another layout, with Lumi off, previews empty with the reason — and is kept once", async () => {
    disconnectLumi();
    const p = await previewQaReport(qa, docx("Some notes"), "notes.docx", { month: "2025-06" }, NOW);
    expect(p).toMatchObject({ month: "2025-06", extractor: "rules", projects: [] });
    expect(p.options.some((o) => o.id === alpha)).toBe(true);
    expect(p.options.some((o) => o.id === foreign)).toBe(false);
    const again = await previewQaReport(qa, docx("Some notes"), "notes.docx", { month: "2025-06" }, NOW);
    expect(again.qaReportId).toBe(p.qaReportId);
  });

  it("confirm writes QA's view, replaces it on re-confirm, and never changes the project", async () => {
    disconnectLumi();
    const p = await previewQaReport(qa, docx("v1"), "qa-v1.docx", { month: "2025-06" }, NOW);
    const first = await confirmQaReport(qa, { qaReportId: p.qaReportId, projects: [view(alpha, "Amber")] }, NOW);
    expect(first).toMatchObject({ month: "2025-06", saved: [{ projectId: alpha, code: "QAR-A", replaced: false }] });
    const p2 = await previewQaReport(qa, docx("v2"), "qa-v2.docx", { month: "2025-06" }, NOW);
    const second = await confirmQaReport(qa, { qaReportId: p2.qaReportId, projects: [view(alpha, "Red")] }, NOW);
    expect(second.saved[0]!.replaced).toBe(true);

    const month = await getQaMonth(pm, "2025-06", NOW);
    const row = month.rows.find((r) => r.projectId === alpha)!;
    expect(row).toMatchObject({ code: "QAR-A", qaRag: "Red", focusNext: "Close the critical defects.", risks: ["UAT slipping"] });
    expect(row.issues.severities).toEqual({ critical: 2, major: 4 });
    expect(month.canUpload).toBe(false);
    expect(month.report?.fileName).toBe("qa-v2.docx");
    const project = await withTenant(qa, (tx) => tx.project.findUniqueOrThrow({ where: { id: alpha }, select: { status: true, statusNote: true } }));
    expect(project).toEqual({ status: "OnTrack", statusNote: null });
    expect(await withTenant(qa, (tx) => tx.auditLog.count({ where: { actorId: qa.userId, entityType: "qa_project_report" } }))).toBe(2);
  });

  it("someone else's upload can't be confirmed; another tenant's project can't be placed or seen", async () => {
    disconnectLumi();
    const p = await previewQaReport(qa, docx("v3"), "qa-v3.docx", { month: "2025-06" }, NOW);
    await expect(confirmQaReport(qa2, { qaReportId: p.qaReportId, projects: [view(alpha, "Green")] }, NOW)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(confirmQaReport(qa, { qaReportId: p.qaReportId, projects: [view(foreign, "Green")] }, NOW)).rejects.toMatchObject({ code: "VALIDATION" });
    const other = await getQaMonth({ tenantId: dbId, userId: "seed", roles: ["HeadOfQA"] }, "2025-06", NOW);
    expect(other.rows.some((r) => r.projectId === alpha)).toBe(false);
  });

  it("an unconfirmed upload is purged after 7 days; a confirmed one stays", async () => {
    disconnectLumi();
    const stale = await previewQaReport(qa, docx("stale"), "stale.docx", { month: "2025-06" }, NOW);
    await withTenant(qa, (tx) => tx.qaReport.update({ where: { id: stale.qaReportId }, data: { createdAt: new Date(NOW.getTime() - 8 * 86_400_000) } }));
    const purged = await withTenant(qa, (tx) => purgeStaleQaReports(tx, 7, NOW));
    expect(purged).toBeGreaterThanOrEqual(1);
    expect(await withTenant(qa, (tx) => tx.qaReport.count({ where: { id: stale.qaReportId } }))).toBe(0);
    expect(await withTenant(qa, (tx) => tx.qaReport.count({ where: { uploadedById: qa.userId, status: "confirmed" } }))).toBeGreaterThan(0);
  });

  it("suggests a project QA names by its short name, only when one fits", () => {
    const projects = [
      { id: "a", code: "A", name: "Swipe Agent Banking" },
      { id: "b", code: "B", name: "Swipeline" },
      { id: "c", code: "C", name: "Data Lake Phase 1" },
      { id: "d", code: "D", name: "Data Lake Phase 2" },
    ];
    const none = { projectId: null, confidence: "none" as const };
    expect(shortNameMatch("Swipe", projects, none)).toEqual({ projectId: "a", confidence: "suggested" });
    expect(shortNameMatch("Data Lake", projects, none)).toEqual(none);
    expect(shortNameMatch("Swipe", projects, { projectId: "b", confidence: "exact" })).toEqual({ projectId: "b", confidence: "exact" });
  });
});
