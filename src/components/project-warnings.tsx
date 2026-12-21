import { isSyncWarning } from "@/lib/alerts/sync-warnings";
import type { Notification } from "@/lib/store/types";

export function ProjectSyncWarnings({ notices }: { notices: Notification[] }) {
  const warnings = notices.filter(isSyncWarning).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  if (warnings.length === 0) return null;
  return (
    <div className="space-y-2">
      {warnings.map((warning) => (
        <div key={warning.id} className="banner warn" role="status">
          <p className="font-medium">{warning.title}</p>
          <p>{warning.body}</p>
        </div>
      ))}
    </div>
  );
}
