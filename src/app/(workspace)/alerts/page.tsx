import { checkAlertsAction } from "@/app/actions/alerts";
import { getWorkspaceRuntime } from "@/server/loaders";
import { AlertsPanel } from "@/components/alerts-panel";
import { PageHeader } from "@/components/page-header";
import { clientProjects } from "@/lib/projects/system";


export const metadata = { title: "Alerts" };

export default async function AlertsPage() {
  const runtime = await getWorkspaceRuntime();
  const projects = clientProjects(await runtime.stores.projects.list());
  const [settings, notices] = await Promise.all([
    Promise.all(projects.map((project) => runtime.stores.alerts.getSettings(project.id))),
    runtime.stores.alerts.listNotifications(
      projects.map((project) => project.id),
      100,
    ),
  ]);
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return (
    <div className="space-y-4">
      <PageHeader
        title="Alerts"
        description="In-app notices when rankings, site health, or estimated traffic drop past the saved thresholds, when a weekly Search Console sync or rank check does not finish, and when flagged live spend waste reaches $0.02. Checking alerts reads stored data and does not call DataForSEO. Spend waste, sync warnings, and unfinished rank checks stay in the app."
        actions={
          <form action={checkAlertsAction}>
            <button type="submit" className="btn btn-primary" title="Reads stored data. Does not call DataForSEO.">
              Check now
              <span className="btn-cost">Free</span>
            </button>
          </form>
        }
      />
      <AlertsPanel
        projects={projects.map((project) => ({ id: project.id, name: project.name }))}
        settings={settings}
        notices={notices.map((notice) => ({ ...notice, projectName: names.get(notice.projectId) ?? notice.projectId }))}
      />
    </div>
  );
}
