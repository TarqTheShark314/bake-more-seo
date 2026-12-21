"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function PickProjectNudge() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  if (params.get("needProject") !== "1") return null;
  return (
    <div className="border-b border-border bg-muted px-4 py-2 text-[13px] text-foreground" role="status">
      Pick a project to open that tool.{" "}
      <button
        type="button"
        className="btn btn-ghost btn-tiny"
        onClick={() => router.replace(pathname)}
      >
        Dismiss
      </button>
    </div>
  );
}
