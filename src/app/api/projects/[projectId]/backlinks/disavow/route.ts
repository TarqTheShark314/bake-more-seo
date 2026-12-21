import { requireApiUser } from "@/lib/auth/guard";
import { disavowFile, reviewRows } from "@/lib/backlinks/disavow";
import { getRuntime, isUuid } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isUuid(projectId)) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const decisions = await runtime.stores.disavow.list(projectId);
  const file = disavowFile(
    project.primaryDomain,
    reviewRows(
      decisions.map((row) => ({ target: row.domainFrom, spamScore: row.spamScore })),
      decisions,
    ),
  );
  const host = project.primaryDomain.replace(/[^a-z0-9.-]+/gi, "-");
  return new Response(file, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="disavow-${host}.txt"`,
    },
  });
}
