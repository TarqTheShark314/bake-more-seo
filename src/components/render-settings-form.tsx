"use client";

import { useState } from "react";
import { saveRenderSettingsAction } from "@/app/actions/audits";
import type { RenderViewport } from "@/lib/store/types";

export function RenderSettingsForm({
  projectId,
  optIn,
  viewport,
}: {
  projectId: string;
  optIn: boolean;
  viewport: RenderViewport;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const nextOptIn = form.get("optIn") === "on";
        const nextViewport = String(form.get("viewport") ?? "desktop");
        setPending(true);
        void saveRenderSettingsAction(projectId, nextOptIn, nextViewport).then((result) => {
          setPending(false);
          setMessage(result.ok ? result.message : result.error);
        });
      }}
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="optIn" defaultChecked={optIn} />
        Also render HTML that is not a JavaScript shell, up to the pass cap
      </label>
      <label className="block text-sm">
        <span className="label">Viewport</span>
        <select name="viewport" defaultValue={viewport} className="select max-w-xs">
          <option value="desktop">Desktop</option>
          <option value="mobile">Mobile</option>
          <option value="both">Desktop and mobile</option>
        </select>
      </label>
      <button type="submit" className="btn btn-secondary" disabled={pending}>
        {pending ? "Saving…" : "Save render settings"}
      </button>
      {message ? <p className="text-sm">{message}</p> : null}
    </form>
  );
}
