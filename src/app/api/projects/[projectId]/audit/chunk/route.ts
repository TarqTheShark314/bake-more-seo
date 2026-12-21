import { after } from "next/server";
import { assessVisibleContinuation, auditContinuationOrigin, performAuditChunk } from "@/lib/audits/continue";
import { auditProgressLine } from "@/lib/audits/progress";
import { requireApiUser } from "@/lib/auth/guard";
import { getRuntime, isUuid } from "@/server/runtime";

// The poll returns immediately. after() crawls one chunk, then asks the schedule route for the next.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isUuid(projectId)) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const assessed = await assessVisibleContinuation({ project, stores: runtime.stores, env: process.env });
  if (assessed.decision.crawl) {
    const origin = auditContinuationOrigin(process.env);
    after(async () => {
      try {
        await performAuditChunk({
          project,
          stores: runtime.stores,
          env: process.env,
          origin,
          fetchImpl: fetch,
        });
      } catch (error) {
        console.error("Audit chunk failed.", error instanceof Error ? error.message : "Audit chunk failed.");
      }
    });
  }
  const pagesCrawled = assessed.run?.pagesCrawled ?? 0;
  const pageCap = assessed.run?.pageCap ?? project.crawlPageCap;
  return Response.json({
    ok: true,
    accepted: assessed.decision.crawl,
    crawled: assessed.decision.crawl,
    paused: assessed.decision.paused,
    reason: assessed.decision.reason,
    status: assessed.run?.status ?? "idle",
    pagesCrawled,
    pageCap,
    coverage: assessed.run?.status === "completed" ? assessed.run.coverage : null,
    progress: auditProgressLine(pagesCrawled, pageCap),
  });
}
