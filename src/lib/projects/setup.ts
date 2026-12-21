import { normalizeSeedList } from "@/lib/projects/niche";

/** Hosts that are fixtures or placeholders, not a client's competitor. */
const PLACEHOLDER_HOSTS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "example.edu",
  "test.com",
  "test.org",
  "test.net",
  "rival.example",
  "example.example",
  "test.example",
  "placeholder.example",
  "competitor.example",
  "foo.example",
  "bar.example",
  "localhost",
]);

const SUMMARY_MIN = 20;

export function isPlaceholderCompetitor(domain: string): boolean {
  const host = domain.trim().toLowerCase().replace(/\.$/, "");
  if (PLACEHOLDER_HOSTS.has(host)) return true;
  const tld = host.split(".").at(-1) ?? "";
  return tld === "test" || tld === "invalid" || tld === "localhost";
}

export function realCompetitorDomains(domains: readonly string[]): string[] {
  return domains.filter((domain) => !isPlaceholderCompetitor(domain));
}

export function businessSummaryReady(summary: string | null | undefined): boolean {
  return (summary?.trim().length ?? 0) >= SUMMARY_MIN;
}

export type SetupGap = { step: string; reason: string };

/** What an existing project still needs. Does not invent keywords from the domain. */
export function projectSetupGaps(project: {
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  competitorDomains: readonly string[];
  systemKey?: string | null;
}): SetupGap[] {
  if (project.systemKey) return [];
  const gaps: SetupGap[] = [];
  if (normalizeSeedList(project.seedKeywords ?? []).length === 0) {
    gaps.push({
      step: "Seed keywords",
      reason: "Add 1–5 seed keywords. The domain name is not used as a keyword.",
    });
  }
  if (!businessSummaryReady(project.businessSummary)) {
    gaps.push({
      step: "Business summary",
      reason: "Add 1–2 sentences about what the company sells. Do not name products it does not sell.",
    });
  }
  const placeholders = project.competitorDomains.filter((domain) => isPlaceholderCompetitor(domain));
  const real = realCompetitorDomains(project.competitorDomains);
  if (real.length === 0) {
    gaps.push({
      step: "Competitors",
      reason: placeholders.length
        ? `Saved competitor ${placeholders.join(", ")} is a placeholder. Add a real competitor domain before gap and overlap run.`
        : "Add at least one competitor domain. Gap and overlap stay off until one is saved.",
    });
  } else if (placeholders.length > 0) {
    gaps.push({
      step: "Competitors",
      reason: `Placeholder domains are ignored for research: ${placeholders.join(", ")}.`,
    });
  }
  return gaps;
}

/** Monthly AEO stays off until seeds and a summary exist. Prompts are not taken from the domain. */
export function aeoSetupBlock(project: {
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  systemKey?: string | null;
}): string | null {
  if (project.systemKey) return "The Prospects project does not run AEO.";
  const seeds = normalizeSeedList(project.seedKeywords ?? []);
  const summary = businessSummaryReady(project.businessSummary);
  if (seeds.length === 0 && !summary) {
    return "Add seed keywords and a business summary before a monthly AEO check. Prompts are not invented from the domain.";
  }
  if (seeds.length === 0) {
    return "Add seed keywords before a monthly AEO check. The domain name is not used as a prompt.";
  }
  if (!summary) return "Add a business summary before a monthly AEO check.";
  return null;
}
