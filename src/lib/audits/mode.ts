import type { AuditMode } from "@/lib/audits/types";

/** Reserved demo domains stay on the fixture fetcher unless AUDIT_MODE=live. */
export function resolveAuditMode(env: NodeJS.ProcessEnv, domain: string): AuditMode {
  const raw = env.AUDIT_MODE?.trim().toLowerCase();
  if (raw === "live") return "live";
  if (raw === "mock") return "mock";
  if (/\.(example|test|invalid|localhost)$/i.test(domain)) return "mock";
  return "live";
}
