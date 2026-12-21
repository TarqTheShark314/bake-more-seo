import { BudgetMeter } from "@/components/budget-meter";
import { ProspectsHeader, ProspectsNav } from "@/components/prospects-nav";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { ensureProspectsProject } from "@/lib/projects/system";
import { EMPTY_SUMMARY, loadMonthRollup, getWorkspaceRuntime } from "@/server/loaders";


export const maxDuration = 180;

export default async function ProspectsLayout({ children }: { children: React.ReactNode }) {
  const runtime = await getWorkspaceRuntime();
  const project = await ensureProspectsProject(runtime.stores);
  const rollup = await loadMonthRollup();
  const summary = rollup.get(project.id) ?? EMPTY_SUMMARY;
  const config = resolveDataForSeoConfig(process.env);
  const activeSource = config.mode === "live" ? "live" : "mock";

  return (
    <div className="space-y-4">
      <ProspectsHeader />
      <ProspectsNav />
      <BudgetMeter projectId={project.id} budgetUsd={project.monthlyApiBudgetUsd} summary={summary} activeSource={activeSource} />
      {children}
    </div>
  );
}
