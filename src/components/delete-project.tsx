"use client";

import { useActionState } from "react";
import { deleteProjectAction, type ProjectFormState } from "@/app/actions/projects";

export function DeleteProject({ projectId, name }: { projectId: string; name: string }) {
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(deleteProjectAction, { error: null });
  return (
    <form action={action} className="space-y-3 rounded-lg border border-destructive/40 bg-severity-critical-bg p-5">
      <h2 className="section-title text-severity-critical">Delete project</h2>
      <p className="text-[13px] text-foreground">Removes {name}, its cached responses, and its spend ledger. This does not call DataForSEO.</p>
      {state.error ? (
        <p role="alert" className="text-[13px] font-medium text-severity-critical">
          {state.error}
        </p>
      ) : null}
      <input type="hidden" name="projectId" value={projectId} />
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" name="confirm" />
        Delete this project and its cached research
      </label>
      <button type="submit" disabled={pending} className="btn btn-danger">
        {pending ? "Deleting…" : "Delete project"}
      </button>
    </form>
  );
}
