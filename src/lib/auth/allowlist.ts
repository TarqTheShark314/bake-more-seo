/**
 * Exact domain match after trim, NFKC, and lowercase.
 * The domain must be the whole host, so subdomains and lookalikes do not pass.
 * Do not switch this to endsWith or a suffix check.
 */
export const AGENCY_EMAIL_DOMAINS = ["partneragency.com", "bakemorepies.com"] as const;

const LOCAL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;

export function agencyEmail(input: string): string | null {
  if (typeof input !== "string") return null;
  const email = input.normalize("NFKC").trim().toLowerCase();
  if (email.length === 0 || email.length > 254) return null;
  if (/[\s\u0000]/.test(email)) return null;
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || domain.length > 253) return null;
  if (!LOCAL.test(local)) return null;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  if (!AGENCY_EMAIL_DOMAINS.includes(domain as (typeof AGENCY_EMAIL_DOMAINS)[number])) return null;
  return `${local}@${domain}`;
}

/** Rate-limit bucket. Plus tags are one mailbox. Delivery still uses the full address. */
export function rateLimitMailbox(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return email;
  const local = email.slice(0, at).split("+")[0] ?? "";
  return `${local}@${email.slice(at + 1)}`;
}
