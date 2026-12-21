import { unstable_rethrow } from "next/navigation";
import { Shell, type ShellProject, type ShellSpend } from "@/components/shell";
import { requireUser } from "@/lib/auth/guard";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { formatUsd } from "@/lib/format";
import { marketLabel } from "@/lib/markets";
import { clientProjects } from "@/lib/projects/system";
import { rollupAccount } from "@/lib/reports/account";
import { getWorkspaceRuntime, loadMonthRollup } from "@/server/loaders";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const runtime = await getWorkspaceRuntime();
  const config = resolveDataForSeoConfig(process.env);
  let projects: ShellProject[] = [];
  let spend: ShellSpend | null = null;
  try {
    const list = await runtime.stores.projects.list();
    const clients = clientProjects(list);
    const dealerships = new Set(await runtime.stores.local.listDealershipIds());
    projects = clients.map((project) => ({
      id: project.id,
      name: project.name,
      primaryDomain: project.primaryDomain,
      market: marketLabel(project.locationCode, project.languageCode),
      dealership: dealerships.has(project.id),
      hasPhysicalLocation: project.hasPhysicalLocation,
    }));
    try {
      const rollup = await loadMonthRollup();
      const account = rollupAccount(clients, rollup, config.mode === "live" ? "live" : "mock");
      spend = {
        spent: formatUsd(account.activeSpendUsd, 2),
        budget: account.budgetUsd > 0 ? formatUsd(account.budgetUsd, 2) : null,
        ratio: account.budgetUtilization,
        monthLabel: new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "America/New_York" }).format(new Date()),
      };
    } catch (error) {
      unstable_rethrow(error);
      spend = null;
    }
  } catch (error) {
    unstable_rethrow(error);
    projects = [];
    spend = null;
  }
  return (
    <Shell config={config} projects={projects} spend={spend} accountEmail={user.email}>
      {children}
    </Shell>
  );
}
