import { DAY_MS } from "@/lib/cache/ttl";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { runSiteAudit } from "@/lib/audits/run";
import { AEO_READINESS_CODES } from "@/lib/aeo/types";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { businessSummaryReady } from "@/lib/projects/setup";
import type { AeoPromptDraft, Project, Stores } from "@/lib/store/types";

export const DEMO_AEO_PROMPTS: AeoPromptDraft[] = [
  { text: "Where can I buy a fresh apple pie near me?", intent: "transactional", active: true },
  { text: "What is the best pie shop for pecan pie?", intent: "commercial", active: true },
  { text: "How do I make a flaky pie crust?", intent: "informational", active: true },
  { text: "Which bakery delivers pumpkin pie?", intent: "transactional", active: true },
  { text: "Is homemade pie better than a bakery pie?", intent: "commercial", active: true },
  { text: "Who sells apple pie for a family dinner?", intent: "commercial", active: true },
  { text: "What pie shop has good reviews for crust?", intent: "commercial", active: true },
  { text: "Where should I order a pecan pie this week?", intent: "transactional", active: true },
];

const READINESS = new Set<string>(AEO_READINESS_CODES);

export const RIVERBEND_DEMO_NAME = "Riverbend (demo)";
export const RIVERBEND_DEMO_DOMAIN = "riverbend.example";
/** Explicit pie fixture for the demo project. Not derived from the domain name. */
export const DEMO_SEED_KEYWORDS = ["apple pie", "pecan pie", "pumpkin pie", "pie crust", "pie shop"];
export const DEMO_BUSINESS_SUMMARY = "Bakery selling fresh pies for local pickup and delivery.";

/** Pie demo prompts belong only on the seeded Riverbend demo project. */
export function isRiverbendDemoProject(project: { name: string; primaryDomain: string }): boolean {
  return project.name === RIVERBEND_DEMO_NAME && project.primaryDomain === RIVERBEND_DEMO_DOMAIN;
}

/** Two mock months for the Riverbend demo. Does not rewrite rank competitors or user prompts. */
export async function ensureDemoAeo(stores: Stores, project: Project, now = new Date()): Promise<boolean> {
  let current = (await stores.projects.get(project.id)) ?? project;
  if (!isRiverbendDemoProject(current)) return false;
  if (current.seedKeywords.length === 0 || !businessSummaryReady(current.businessSummary)) {
    const filled = await stores.projects.update(current.id, {
      name: current.name,
      primaryDomain: current.primaryDomain,
      competitorDomains: current.competitorDomains,
      monthlyApiBudgetUsd: current.monthlyApiBudgetUsd,
      rankCompetitorDomains: current.rankCompetitorDomains,
      seedKeywords: current.seedKeywords.length > 0 ? current.seedKeywords : [...DEMO_SEED_KEYWORDS],
      businessSummary: businessSummaryReady(current.businessSummary) ? current.businessSummary : DEMO_BUSINESS_SUMMARY,
    });
    if (filled) current = filled;
  }
  const existing = await stores.aeo.latestCompleted(current.id);
  if (existing) return false;
  const prompts = await stores.aeo.listPrompts(current.id);
  if (prompts.length > 0) return false;
  await stores.aeo.replacePrompts(current.id, DEMO_AEO_PROMPTS);
  const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
  const env = { ...process.env, DATAFORSEO_MODE: "mock" };
  const later = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12, 0, 0, 0));
  const earlier = new Date(later.getTime() - 30 * DAY_MS);
  await runProjectAeoCheck({ project: current, stores, client, env, now: earlier, force: false });
  await runProjectAeoCheck({ project: current, stores, client, env, now: later, force: false });
  const audit = await stores.audits.latestCompleted(current.id);
  const issues = audit ? await stores.audits.listIssues(current.id, audit.id) : [];
  const hasReadinessCode = issues.some((issue) => READINESS.has(issue.code));
  if (!audit || !hasReadinessCode) {
    await runSiteAudit({
      project: current,
      stores,
      env: { ...process.env, AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" },
    });
  }
  return true;
}
