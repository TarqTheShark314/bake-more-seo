import { loadMonthlyReport } from "@/lib/reports/monthly";
import { clientProjects } from "@/lib/projects/system";
import { authorizeSchedule } from "@/lib/schedule/auth";
import type { Project, Stores } from "@/lib/store/types";

/**
 * Scheduled artifact generation stays off.
 * The route must not email, post to Slack, or send a client a link.
 * Flip this only in a later change that also turns on a workflow.
 */
export const MONTHLY_REPORT_SCHEDULE_ENABLED = false;

export async function saveMonthlyReport(stores: Stores, project: Project, now = new Date()) {
  const snapshot = await loadMonthlyReport(stores, project, now);
  return stores.monthlyReports.upsert({ projectId: project.id, period: snapshot.period, snapshot, now });
}

/** Writes one saved artifact per client project. Does not deliver it. */
export async function generateMonthlyReportArtifacts(stores: Stores, now = new Date()): Promise<{ generated: number }> {
  const projects = clientProjects(await stores.projects.list());
  for (const project of projects) await saveMonthlyReport(stores, project, now);
  return { generated: projects.length };
}

export async function handleMonthlyReportSchedule(input: {
  stores: Stores;
  env: NodeJS.ProcessEnv;
  authorization: string | null;
  now?: Date;
}): Promise<{ status: number; body: { ok: boolean; error?: string; generated: number; delivered: false } }> {
  const auth = authorizeSchedule(input.env, input.authorization);
  if (!auth.ok) {
    return { status: auth.status, body: { ok: false, error: auth.message, generated: 0, delivered: false } };
  }
  if (!MONTHLY_REPORT_SCHEDULE_ENABLED) {
    return {
      status: 503,
      body: {
        ok: false,
        error: "Monthly report generation is disabled. This route does not email, post to Slack, or send a client link.",
        generated: 0,
        delivered: false,
      },
    };
  }
  const result = await generateMonthlyReportArtifacts(input.stores, input.now ?? new Date());
  return { status: 200, body: { ok: true, generated: result.generated, delivered: false } };
}

export function sharePath(token: string): string {
  return `/share/reports/${token}`;
}
