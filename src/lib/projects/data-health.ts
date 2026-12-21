import { DAY_MS } from "@/lib/cache/ttl";
import { formatTimestamp } from "@/lib/format";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { aeoSetupBlock, projectSetupGaps, realCompetitorDomains } from "@/lib/projects/setup";
import { scheduledKeywordPlan } from "@/lib/schedule/plan";
import { AEO_SCHEDULE_INTERVAL_DAYS } from "@/lib/schedule/profile";
import type { Project, Stores } from "@/lib/store/types";

export type DataHealthItem = {
  step: string;
  reason: string;
};

/** Steps the monthly Labs plan omits. Ranked keywords and traffic still run. */
export function researchPlanSkips(project: {
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  competitorDomains: readonly string[];
  systemKey?: string | null;
}): DataHealthItem[] {
  const notes: DataHealthItem[] = [];
  const keywords = scheduledKeywordPlan(project);
  if (keywords.source === "skipped") {
    notes.push({ step: "Keyword ideas and overview", reason: keywords.label });
  }
  if (realCompetitorDomains(project.competitorDomains).length === 0) {
    notes.push({
      step: "Keyword gap and overlap",
      reason: "Skipped. Add at least one real competitor domain. Placeholder domains such as rival.example do not count, and the monthly plan does not run gap or overlap without one.",
    });
  }
  return notes;
}

export function trackingSkips(input: {
  now: Date;
  rankKeywordCount: number;
  rankFinishedAt: Date | null;
  aeoActivePromptCount: number;
  aeoFinishedAt: Date | null;
}): DataHealthItem[] {
  return [
    rankWeekOrMissing({
      count: input.rankKeywordCount,
      finishedAt: input.rankFinishedAt,
      now: input.now,
    }),
    intervalOrMissing({
      step: "AEO",
      count: input.aeoActivePromptCount,
      finishedAt: input.aeoFinishedAt,
      now: input.now,
      days: AEO_SCHEDULE_INTERVAL_DAYS,
      missing: "Skipped. No active prompts are saved, so the monthly job does not call DataForSEO.",
      fresh: "monthly",
    }),
  ].flatMap((item) => (item ? [item] : []));
}

function rankWeekOrMissing(input: { count: number; finishedAt: Date | null; now: Date }): DataHealthItem | null {
  if (input.count === 0) {
    return { step: "Position tracking", reason: "Skipped. No tracked keywords are saved, so the weekly job does not call DataForSEO." };
  }
  if (input.finishedAt && weekStamp(input.finishedAt) === weekStamp(input.now)) {
    return {
      step: "Position tracking",
      reason: `Skipped. The last check finished ${formatTimestamp(input.finishedAt.toISOString())}, already inside this week's rank check.`,
    };
  }
  return null;
}

function intervalOrMissing(input: {
  step: string;
  count: number;
  finishedAt: Date | null;
  now: Date;
  days: number;
  missing: string;
  fresh: string;
}): DataHealthItem | null {
  if (input.count === 0) return { step: input.step, reason: input.missing };
  if (input.finishedAt && input.now.getTime() - input.finishedAt.getTime() < input.days * DAY_MS) {
    return {
      step: input.step,
      reason: `Skipped. The last check finished ${formatTimestamp(input.finishedAt.toISOString())}, still inside the ${input.days}-day ${input.fresh} window.`,
    };
  }
  return null;
}

export async function loadProjectDataHealth(stores: Stores, project: Project, now = new Date()): Promise<DataHealthItem[]> {
  const [keywords, rank, prompts, aeo] = await Promise.all([
    stores.ranks.listKeywords(project.id),
    stores.ranks.latestCompleted(project.id),
    stores.aeo.listPrompts(project.id),
    stores.aeo.latestCompleted(project.id),
  ]);
  const blocked = aeoSetupBlock(project);
  const tracking = trackingSkips({
    now,
    rankKeywordCount: keywords.length,
    rankFinishedAt: rank?.finishedAt ?? null,
    aeoActivePromptCount: prompts.filter((prompt) => prompt.active).length,
    aeoFinishedAt: aeo?.finishedAt ?? null,
  }).filter((item) => !(blocked && item.step === "AEO"));
  return [
    ...projectSetupGaps(project),
    ...researchPlanSkips(project),
    ...(blocked ? [{ step: "AEO", reason: blocked }] : []),
    ...tracking,
  ];
}
