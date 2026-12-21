"use client";

import { useActionState, useState } from "react";
import { markAlertReadAction, saveAlertSettingsAction, type AlertFormState } from "@/app/actions/alerts";
import type { AlertSettings, Notification } from "@/lib/store/types";

const initial: AlertFormState = { error: null, message: null };

export function AlertsPanel({
  projects,
  settings,
  notices,
}: {
  projects: Array<{ id: string; name: string }>;
  settings: AlertSettings[];
  notices: Array<Notification & { projectName: string }>;
}) {
  const [state, action, pending] = useActionState(saveAlertSettingsAction, initial);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const current = settings.find((item) => item.projectId === projectId);
  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-5">
        <h2 className="section-title">Thresholds</h2>
        <p className="lede">
          A rank alert fires when a tracked keyword falls by more than the position threshold. Site health and traffic alert when the drop is at least the threshold. Email and Slack payloads are built and left off, so nothing is sent.
        </p>
        <form action={action} className="grid gap-3 md:grid-cols-4">
          <label className="text-sm">
            <span className="label">Project</span>
            <select name="projectId" className="input" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="label">Rank drop, positions</span>
            <input key={`${projectId}-rank`} name="rankDrop" className="input" defaultValue={String(current?.rankDropPositions ?? 5)} inputMode="numeric" />
          </label>
          <label className="text-sm">
            <span className="label">Site health drop, points</span>
            <input key={`${projectId}-health`} name="healthDrop" className="input" defaultValue={String(current?.healthDropPoints ?? 5)} inputMode="decimal" />
          </label>
          <label className="text-sm">
            <span className="label">Traffic drop, percent</span>
            <input key={`${projectId}-traffic`} name="trafficDrop" className="input" defaultValue={String(current?.trafficDropPct ?? 20)} inputMode="decimal" />
          </label>
          <button type="submit" className="btn btn-primary md:col-span-4 w-fit" disabled={pending || projects.length === 0}>
            {pending ? "Saving…" : "Save thresholds"}
          </button>
        </form>
        {state.error ? <p className="alert alert-error">{state.error}</p> : null}
        {state.message ? <p className="alert alert-ok">{state.message}</p> : null}
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="section-title">Notifications</h2>
        {notices.length === 0 ? <p className="lede">No alerts yet.</p> : null}
        <ul className="space-y-3">
          {notices.map((notice) => (
            <li key={notice.id} className="border-b border-border pb-3">
              <p className="font-medium">
                {notice.title}
                {notice.readAt ? <span className="ml-2 text-xs text-muted-foreground">Read</span> : <span className="ml-2 text-xs">Unread</span>}
              </p>
              <p className="text-sm text-muted-foreground">{notice.projectName}</p>
              <p className="mt-1 text-sm">{notice.body}</p>
              {notice.readAt ? null : (
                <form action={markAlertReadAction} className="mt-2">
                  <input type="hidden" name="projectId" value={notice.projectId} />
                  <input type="hidden" name="id" value={notice.id} />
                  <button type="submit" className="btn btn-secondary">
                    Mark read
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
