"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import type { EndpointId } from "@/lib/cache/ttl";
import { DomainError, normalizeDomain, parseKeywordList } from "@/lib/domains";
import { parseMarket } from "@/lib/markets";
import { intersectionTargets } from "@/lib/research/intersection";
import { parsePositionWindow } from "@/lib/research/position";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import {
  runBulkTraffic,
  runCompetitorsDomain,
  runDomainIntersection,
  runKeywordIdeas,
  runKeywordOverview,
  runRankedKeywords,
  runRelevantPages,
} from "@/lib/research/service";
import { LIMITS, clampLimit } from "@/lib/dataforseo/tasks";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

function fail<T>(endpoint: EndpointId, prev: QueryOutcome<T> | null, message: string): QueryOutcome<T> {
  if (!prev) return emptyOutcome(endpoint, message, { recorded: false });
  return { ...prev, error: message, recorded: false };
}

function readMarket(formData: FormData) {
  return parseMarket(String(formData.get("market") ?? ""));
}

function readLimit(formData: FormData, fallback: number, max: number) {
  const parsed = Number(String(formData.get("limit") ?? ""));
  if (!Number.isInteger(parsed)) return fallback;
  return clampLimit(parsed, max, fallback);
}

async function requireProject(projectId: string) {
  if (!isUuid(projectId)) return null;
  return getRuntime().stores.projects.get(projectId);
}

function context() {
  const runtime = getRuntime();
  return runtime;
}

export async function runRankedAction(
  prev: QueryOutcome<import("@/lib/dataforseo/types").RankedKeywordRow> | null,
  formData: FormData,
): Promise<QueryOutcome<import("@/lib/dataforseo/types").RankedKeywordRow>> {
  await requireUser();
  const endpoint = "labs.ranked_keywords" as const;
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return fail(endpoint, prev, "Project not found.");
  const market = readMarket(formData);
  if (!market) return fail(endpoint, prev, "Choose a market.");
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return fail(endpoint, prev, runtime.config.message);
  const otherDomain = String(formData.get("otherDomain") ?? "").trim();
  const rankedDomain = String(formData.get("rankedDomain") ?? "").trim();
  let target = project.primaryDomain;
  try {
    if (otherDomain) target = normalizeDomain(otherDomain);
    else if (rankedDomain) target = normalizeDomain(rankedDomain);
  } catch (error) {
    return fail(endpoint, prev, error instanceof DomainError ? error.message : "Enter a domain like example.com.");
  }
  const window = parsePositionWindow(
    String(formData.get("positionMode") ?? "any"),
    String(formData.get("positionMin") ?? ""),
    String(formData.get("positionMax") ?? ""),
  );
  if (!window.ok) return fail(endpoint, prev, window.message);
  const limit = readLimit(formData, LIMITS.ranked.default, LIMITS.ranked.max);
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(
    paidRequestKey(project.id, endpoint, { target, market, limit, position: window.position, refresh }),
    Date.now(),
    () =>
      runRankedKeywords(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, target, market, limit, position: window.position, refresh },
      ),
  );
  revalidatePath(`/projects/${project.id}`);
  return outcome;
}

export async function runTopPagesAction(
  prev: QueryOutcome<import("@/lib/dataforseo/types").RelevantPageRow> | null,
  formData: FormData,
): Promise<QueryOutcome<import("@/lib/dataforseo/types").RelevantPageRow>> {
  await requireUser();
  const endpoint = "labs.relevant_pages" as const;
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return fail(endpoint, prev, "Project not found.");
  const market = readMarket(formData);
  if (!market) return fail(endpoint, prev, "Choose a market.");
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return fail(endpoint, prev, runtime.config.message);
  const limit = readLimit(formData, LIMITS.pages.default, LIMITS.pages.max);
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(
    paidRequestKey(project.id, endpoint, { target: project.primaryDomain, market, limit, refresh }),
    Date.now(),
    () =>
      runRelevantPages(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, target: project.primaryDomain, market, limit, refresh },
      ),
  );
  revalidatePath(`/projects/${project.id}`);
  return outcome;
}

export async function runOverviewAction(
  prev: QueryOutcome<import("@/lib/dataforseo/types").KeywordMetricRow> | null,
  formData: FormData,
): Promise<QueryOutcome<import("@/lib/dataforseo/types").KeywordMetricRow>> {
  await requireUser();
  const endpoint = "labs.keyword_overview" as const;
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return fail(endpoint, prev, "Project not found.");
  const market = readMarket(formData);
  if (!market) return fail(endpoint, prev, "Choose a market.");
  let keywords: string[];
  try {
    keywords = parseKeywordList(String(formData.get("keywords") ?? ""), LIMITS.overviewKeywords.max);
  } catch (error) {
    return fail(endpoint, prev, error instanceof DomainError ? error.message : "Check the keyword list.");
  }
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return fail(endpoint, prev, runtime.config.message);
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(
    paidRequestKey(project.id, endpoint, { keywords, market, refresh }),
    Date.now(),
    () =>
      runKeywordOverview(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, keywords, market, refresh },
      ),
  );
  revalidatePath(`/projects/${project.id}`);
  return outcome;
}

export async function runIdeasAction(
  prev: QueryOutcome<import("@/lib/dataforseo/types").KeywordMetricRow> | null,
  formData: FormData,
): Promise<QueryOutcome<import("@/lib/dataforseo/types").KeywordMetricRow>> {
  await requireUser();
  const endpoint = "labs.keyword_ideas" as const;
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return fail(endpoint, prev, "Project not found.");
  const market = readMarket(formData);
  if (!market) return fail(endpoint, prev, "Choose a market.");
  let keywords: string[];
  try {
    keywords = parseKeywordList(String(formData.get("keywords") ?? ""), 5);
  } catch (error) {
    return fail(endpoint, prev, error instanceof DomainError ? error.message : "Check the seed keywords.");
  }
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return fail(endpoint, prev, runtime.config.message);
  const limit = readLimit(formData, LIMITS.ideas.default, LIMITS.ideas.max);
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(
    paidRequestKey(project.id, endpoint, { keywords, market, limit, refresh }),
    Date.now(),
    () =>
      runKeywordIdeas(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, keywords, market, limit, refresh },
      ),
  );
  revalidatePath(`/projects/${project.id}`);
  return outcome;
}

export async function runOverlapAction(
  prev: QueryOutcome<import("@/lib/dataforseo/types").IntersectionRow> | null,
  formData: FormData,
): Promise<QueryOutcome<import("@/lib/dataforseo/types").IntersectionRow>> {
  await requireUser();
  return runIntersection(prev, formData);
}

async function runIntersection(
  prev: QueryOutcome<import("@/lib/dataforseo/types").IntersectionRow> | null,
  formData: FormData,
) {
  const endpoint = "labs.domain_intersection" as const;
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return fail(endpoint, prev, "Project not found.");
  const market = readMarket(formData);
  if (!market) return fail(endpoint, prev, "Choose a market.");
  const competitor = String(formData.get("competitor") ?? "");
  if (!project.competitorDomains.includes(competitor)) {
    return fail(endpoint, prev, "Choose a competitor saved on this project.");
  }
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return fail(endpoint, prev, runtime.config.message);
  const { target1, target2 } = intersectionTargets(project.primaryDomain, competitor, true);
  const limit = readLimit(formData, LIMITS.intersection.default, LIMITS.intersection.max);
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(
    paidRequestKey(project.id, endpoint, { target1, target2, market, limit, refresh }),
    Date.now(),
    () =>
      runDomainIntersection(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, target1, target2, intersections: true, market, limit, refresh },
      ),
  );
  revalidatePath(`/projects/${project.id}`);
  return outcome;
}

export async function runTrafficAction(
  prev: QueryOutcome<import("@/lib/dataforseo/types").TrafficRow> | null,
  formData: FormData,
): Promise<QueryOutcome<import("@/lib/dataforseo/types").TrafficRow>> {
  await requireUser();
  const endpoint = "labs.bulk_traffic_estimation" as const;
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return fail(endpoint, prev, "Project not found.");
  const market = readMarket(formData);
  if (!market) return fail(endpoint, prev, "Choose a market.");
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return fail(endpoint, prev, runtime.config.message);
  const targets = [project.primaryDomain, ...project.competitorDomains];
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(
    paidRequestKey(project.id, endpoint, { targets, market, refresh }),
    Date.now(),
    () =>
      runBulkTraffic(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, targets, market, refresh },
      ),
  );
  revalidatePath(`/projects/${project.id}`);
  return outcome;
}

export async function discoverCompetitorsAction(_prev: { error: string | null }, formData: FormData): Promise<{ error: string | null }> {
  await requireUser();
  const project = await requireProject(String(formData.get("projectId") ?? ""));
  if (!project) return { error: "Project not found." };
  if (project.systemKey !== null) return { error: "The Prospects project does not discover competitors." };
  const runtime = context();
  if (runtime.config.mode === "misconfigured") return { error: runtime.config.message };
  const market = parseMarket(`${project.locationCode}:${project.languageCode}`);
  if (!market) return { error: "Choose a market." };
  const outcome = await dedupePaid(paidRequestKey(project.id, "labs.competitors_domain", { refresh: formData.get("refresh") === "on" }), Date.now(), () => runCompetitorsDomain(
    { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
    {
      projectId: project.id,
      target: project.primaryDomain,
      market,
      limit: 10,
      excludeDomains: [project.primaryDomain, ...project.competitorDomains],
      refresh: formData.get("refresh") === "on",
    },
  ));
  revalidatePath(`/projects/${project.id}/competitors`);
  if (outcome.budgetBlocked || outcome.error) return { error: outcome.error ?? "The monthly budget cannot cover this estimate." };
  return { error: null };
}
