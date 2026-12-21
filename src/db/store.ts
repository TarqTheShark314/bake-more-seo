import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { EndpointId } from "@/lib/cache/ttl";
import { annotateSpend, PAID_INFLIGHT_MS } from "@/lib/cost/ledger";
import { RANK_402_RETRY_MARK } from "@/lib/ranks/retry-mark";
import { evaluateBudget, roundUsd, type SpendSummary } from "@/lib/cost/money";
import type { ResultMeta } from "@/lib/dataforseo/types";
import type { CacheEntry, PaidLockClaim, Project, ProjectDraft, SpendDraft, SpendEntry, SpendFlag, SpendStatus, Stores } from "@/lib/store/types";
import { createPostgresAlertStore } from "@/db/alert-store";
import { createPostgresAeoStore } from "@/db/aeo-store";
import { createPostgresDisavowStore } from "@/db/disavow-store";
import { createPostgresContentStore } from "@/db/content-store";
import { createPostgresMonthlyReportStore } from "@/db/report-store";
import { createPostgresLocalStore } from "@/db/local-store";
import { createPostgresAuditStore } from "@/db/audit-store";
import { createPostgresRankStore } from "@/db/rank-store";
import { createPostgresResearchStores } from "@/db/research-store";
import { SystemProjectConflict } from "@/lib/projects/system";
import { getDb } from "@/db/client";
import { apiCache, apiSpend, paidCallLocks, projects } from "@/db/schema";
import type { SpendEndpoint } from "@/lib/cache/ttl";
import { withRankDefaults } from "@/lib/ranks/defaults";
import type { RankDevice } from "@/lib/ranks/types";
import { DEFAULT_CRAWL_PAGE_CAP } from "@/lib/audits/constants";
import type { CmsProvider } from "@/lib/audits/types";

function money(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asEndpoint(value: string): EndpointId {
  return value as EndpointId;
}

function asSource(value: string): "live" | "mock" {
  return value === "live" ? "live" : "mock";
}

type SpendExecutor = Pick<ReturnType<typeof getDb>, "select" | "update" | "delete">;

async function retireStaleHolds(executor: SpendExecutor, projectId?: string, now: Date = new Date()) {
  const cutoff = new Date(now.getTime() - PAID_INFLIGHT_MS);
  const stale = await executor
    .select()
    .from(apiSpend)
    .where(
      projectId
        ? and(eq(apiSpend.costState, "reserved"), lt(apiSpend.createdAt, cutoff), eq(apiSpend.projectId, projectId))
        : and(eq(apiSpend.costState, "reserved"), lt(apiSpend.createdAt, cutoff)),
    );
  for (const row of stale) {
    const siblings = row.runId
      ? await executor
          .select({ id: apiSpend.id })
          .from(apiSpend)
          .where(and(eq(apiSpend.runId, row.runId), sql`${apiSpend.id} <> ${row.id}`))
          .limit(1)
      : [];
    const ledgerKept = Boolean(row.paramsHash) || (row.error ?? "").includes("could not be saved");
    if (!row.paramsHash && !ledgerKept && siblings.length > 0) {
      await executor.delete(apiSpend).where(eq(apiSpend.id, row.id));
      continue;
    }
    if (!row.paramsHash && !ledgerKept) {
      await executor
        .update(apiSpend)
        .set({ costState: "measured", costUsd: "0.000000", status: "failed", error: "The run ended before the call was sent." })
        .where(eq(apiSpend.id, row.id));
      continue;
    }
    await executor
      .update(apiSpend)
      .set({
        costState: "unknown",
        costUsd: null,
        status: "aborted-after-send",
        flag: "aborted-after-send",
        error:
          ledgerKept && (row.error ?? "").includes("could not be saved")
            ? row.error
            : "The paid call was still in flight after the provider window and was aborted after send. It was not bought again.",
      })
      .where(eq(apiSpend.id, row.id));
  }
}

function inflightAgeSql() {
  return sql`(${PAID_INFLIGHT_MS / 1000} * interval '1 second')`;
}

function staleRunHoldSql() {
  return sql`${apiSpend.costState} = 'reserved' and ${apiSpend.paramsHash} is null and ${apiSpend.createdAt} < now() - ${inflightAgeSql()}`;
}

function countedAmountSql(excludeStaleHolds = true) {
  return sql`case
    when position(${RANK_402_RETRY_MARK}::text in coalesce(${apiSpend.error}, '')) > 0 then 0
    when ${excludeStaleHolds ? staleRunHoldSql() : sql`false`} then 0
    when ${apiSpend.costState} = 'unknown' and (
      ${apiSpend.status} = 'failed'
      or (${apiSpend.status} is null and ${apiSpend.error} is not null and position('aborted after send' in lower(coalesce(${apiSpend.error}, ''))) = 0)
    ) then 0
    when ${apiSpend.costState} = 'unknown' or ${apiSpend.costState} = 'reserved' then ${apiSpend.estimatedCostUsd}
    else coalesce(${apiSpend.costUsd}, 0)
  end`;
}

/**
 * Matches isUnconfirmedSpend: an abort whose cost was never measured.
 * An aborted row that already has a cost stays in the confirmed total.
 */
function unconfirmedAbortSql() {
  return sql`(
    ${apiSpend.costUsd} is null
    and ${apiSpend.costState} <> 'reserved'
    and (
      ${apiSpend.status} = 'aborted-after-send'
      or position('aborted after send' in lower(coalesce(${apiSpend.error}, ''))) > 0
    )
  )`;
}

/** Confirmed spend. The budget guard still uses countedAmountSql, which keeps the unconfirmed estimate. */
function confirmedAmountSql(excludeStaleHolds = true) {
  return sql`case when ${unconfirmedAbortSql()} then 0 else ${countedAmountSql(excludeStaleHolds)} end`;
}

function notCoveredByHoldSql() {
  return sql`not (
    ${apiSpend.paramsHash} is not null
    and ${apiSpend.runId} is not null
    and exists (
      select 1 from api_spend hold
      where hold.run_id = ${apiSpend.runId}
        and hold.id <> ${apiSpend.id}
        and hold.cost_state = 'reserved'
        and hold.params_hash is null
        and hold.created_at >= now() - ${inflightAgeSql()}
    )
  )`;
}

function staleWasteSql() {
  return sql`(${apiSpend.flag} in ('duplicate', 'aborted-after-send', 'retry-rebuy') or (${apiSpend.costState} = 'reserved' and ${apiSpend.paramsHash} is not null and ${apiSpend.createdAt} < now() - ${inflightAgeSql()}))`;
}

function asCmsProvider(value: string | null): CmsProvider | null {
  if (value === "wordpress" || value === "shopify" || value === "webflow") return value;
  return null;
}

function asSpendSource(value: string): SpendEntry["source"] {
  if (value === "live" || value === "mock" || value === "cache") return value;
  return "mock";
}

function asSpendEndpoint(value: string): SpendEndpoint {
  if (
    value === "serp.google_organic" ||
    value === "aeo.llm_responses" ||
    value === "aeo.llm_mentions" ||
    value === "aeo.grok" ||
    value === "aeo.prompt_aio" ||
    value === "aeo.ai_mode" ||
    value === "aeo.ai_keyword_volume" ||
    value === "aeo.visibility" ||
    value === "aeo.mention_index" ||
    value === "aeo.prompt_research" ||
    value === "content.llm"
  ) {
    return value;
  }
  return asEndpoint(value);
}

function asDevices(value: unknown): RankDevice[] {
  if (!Array.isArray(value)) return ["desktop", "mobile"];
  const devices = value.filter((item): item is RankDevice => item === "desktop" || item === "mobile");
  return devices.length > 0 ? devices : ["desktop", "mobile"];
}

function mapProject(row: typeof projects.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    primaryDomain: row.primaryDomain,
    competitorDomains: row.competitorDomains ?? [],
    monthlyApiBudgetUsd: money(row.monthlyApiBudgetUsd),
    crawlPageCap: row.crawlPageCap ?? DEFAULT_CRAWL_PAGE_CAP,
    cmsProvider: asCmsProvider(row.cmsProvider),
    locationCode: row.locationCode ?? 2840,
    languageCode: row.languageCode ?? "en",
    devices: asDevices(row.devices),
    rankCompetitorDomains: row.rankCompetitorDomains ?? [],
    systemKey: row.systemKey ?? null,
    gscProperty: row.gscProperty ?? null,
    seedKeywords: row.seedKeywords ?? [],
    businessSummary: row.businessSummary ?? null,
    hasPhysicalLocation: row.hasPhysicalLocation ?? false,
    physicalAddress: row.physicalAddress ?? null,
    physicalCity: row.physicalCity ?? null,
    brandTerms: row.brandTerms ?? [],
    competitorBrandTerms: row.competitorBrandTerms ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCache(row: typeof apiCache.$inferSelect): CacheEntry {
  return {
    id: row.id,
    projectId: row.projectId,
    endpoint: asEndpoint(row.endpoint),
    paramsHash: row.paramsHash,
    params: row.params,
    rawPayload: row.rawPayload,
    rows: Array.isArray(row.normalizedRows) ? row.normalizedRows : [],
    meta: (row.normalizedMeta ?? { totalCount: null, itemsCount: null }) as ResultMeta,
    costUsd: money(row.costUsd) ?? 0,
    source: asSource(row.source),
    fetchedAt: row.fetchedAt,
    expiresAt: row.expiresAt,
  };
}

function mapSpend(row: typeof apiSpend.$inferSelect): SpendEntry {
  return {
    id: row.id,
    projectId: row.projectId,
    endpoint: asSpendEndpoint(row.endpoint),
    cacheHit: row.cacheHit,
    stale: row.stale,
    budgetBlocked: row.budgetBlocked,
    costUsd: row.costState === "unknown" ? null : money(row.costUsd) ?? 0,
    estimatedCostUsd: money(row.estimatedCostUsd) ?? 0,
    costState: row.costState === "unknown" ? "unknown" : row.costState === "reserved" ? "reserved" : "measured",
    source: asSpendSource(row.source),
    error: row.error,
    provider: row.provider,
    paramsHash: row.paramsHash,
    status: asSpendStatus(row.status),
    runId: row.runId,
    flag: asSpendFlag(row.flag),
    createdAt: row.createdAt,
  };
}

function asSpendStatus(value: string | null): SpendStatus | null {
  if (value === "ok" || value === "aborted-after-send" || value === "failed" || value === "cached-hit") return value;
  return null;
}

function asSpendFlag(value: string | null): SpendFlag | null {
  if (value === "duplicate" || value === "aborted-after-send" || value === "retry-rebuy" || value === "intentional") return value;
  return null;
}

export function createPostgresStores(database?: ReturnType<typeof getDb>): Stores {
  const db = database ?? getDb();
  const research = createPostgresResearchStores();
  return {
    projects: {
      async list() {
        const rows = await db.select().from(projects).orderBy(desc(projects.createdAt));
        return rows.map(mapProject);
      },
      async get(id) {
        const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
        return rows[0] ? mapProject(rows[0]) : null;
      },
      async create(draft: ProjectDraft) {
        const rank = withRankDefaults(draft);
        const rows = await db
          .insert(projects)
          .values({
            name: draft.name,
            primaryDomain: draft.primaryDomain,
            competitorDomains: draft.competitorDomains,
            monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd === null ? null : draft.monthlyApiBudgetUsd.toFixed(2),
            crawlPageCap: draft.crawlPageCap ?? DEFAULT_CRAWL_PAGE_CAP,
            cmsProvider: draft.cmsProvider ?? null,
            locationCode: rank.locationCode,
            languageCode: rank.languageCode,
            devices: rank.devices,
            rankCompetitorDomains: rank.rankCompetitorDomains,
            gscProperty: draft.gscProperty ?? null,
            seedKeywords: draft.seedKeywords ?? [],
            businessSummary: draft.businessSummary ?? null,
            hasPhysicalLocation: draft.hasPhysicalLocation ?? false,
            physicalAddress: draft.physicalAddress ?? null,
            physicalCity: draft.physicalCity ?? null,
            brandTerms: draft.brandTerms ?? [],
            competitorBrandTerms: draft.competitorBrandTerms ?? [],
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error("Could not create the project.");
        return mapProject(row);
      },
      async update(id, draft) {
        const current = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
        const row = current[0];
        if (!row) return null;
        if (row.systemKey !== null) return null;
        const rank = withRankDefaults(draft, mapProject(row));
        const rows = await db
          .update(projects)
          .set({
            name: draft.name,
            primaryDomain: draft.primaryDomain,
            competitorDomains: draft.competitorDomains,
            monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd === null ? null : draft.monthlyApiBudgetUsd.toFixed(2),
            ...(draft.crawlPageCap === undefined ? {} : { crawlPageCap: draft.crawlPageCap }),
            ...(draft.cmsProvider === undefined ? {} : { cmsProvider: draft.cmsProvider }),
            ...(draft.gscProperty === undefined ? {} : { gscProperty: draft.gscProperty }),
            locationCode: rank.locationCode,
            languageCode: rank.languageCode,
            devices: rank.devices,
            rankCompetitorDomains: rank.rankCompetitorDomains,
            ...(draft.seedKeywords === undefined ? {} : { seedKeywords: draft.seedKeywords }),
            ...(draft.businessSummary === undefined ? {} : { businessSummary: draft.businessSummary }),
            ...(draft.hasPhysicalLocation === undefined ? {} : { hasPhysicalLocation: draft.hasPhysicalLocation }),
            ...(draft.physicalAddress === undefined ? {} : { physicalAddress: draft.physicalAddress }),
            ...(draft.physicalCity === undefined ? {} : { physicalCity: draft.physicalCity }),
            ...(draft.brandTerms === undefined ? {} : { brandTerms: draft.brandTerms }),
            ...(draft.competitorBrandTerms === undefined ? {} : { competitorBrandTerms: draft.competitorBrandTerms }),
            updatedAt: new Date(),
          })
          .where(eq(projects.id, id))
          .returning();
        return rows[0] ? mapProject(rows[0]) : null;
      },
      async delete(id) {
        const current = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
        if (current[0]?.systemKey) return false;
        const rows = await db.delete(projects).where(eq(projects.id, id)).returning({ id: projects.id });
        return rows.length > 0;
      },
      async getBySystemKey(systemKey: string) {
        const rows = await db.select().from(projects).where(eq(projects.systemKey, systemKey)).limit(1);
        return rows[0] ? mapProject(rows[0]) : null;
      },
      async getByGscProperty(gscProperty: string) {
        const rows = await db.select().from(projects).where(eq(projects.gscProperty, gscProperty)).limit(1);
        return rows[0] ? mapProject(rows[0]) : null;
      },
      async insertSystemProject(draft) {
        try {
          const rows = await db
            .insert(projects)
            .values({
              name: draft.name,
              primaryDomain: draft.primaryDomain,
              competitorDomains: draft.competitorDomains,
              monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd.toFixed(2),
              crawlPageCap: draft.crawlPageCap,
              systemKey: draft.systemKey,
              gscProperty: null,
              seedKeywords: [],
              businessSummary: null,
            })
            .returning();
          const row = rows[0];
          if (!row) throw new Error("Could not create the Prospects project.");
          return mapProject(row);
        } catch (error) {
          if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505") {
            throw new SystemProjectConflict();
          }
          throw error;
        }
      },
    },
    cache: {
      async get(projectId, endpoint, paramsHash) {
        const rows = await db
          .select()
          .from(apiCache)
          .where(and(eq(apiCache.projectId, projectId), eq(apiCache.endpoint, endpoint), eq(apiCache.paramsHash, paramsHash)))
          .limit(1);
        return rows[0] ? mapCache(rows[0]) : null;
      },
      async latest(projectId, endpoint) {
        const rows = await db
          .select()
          .from(apiCache)
          .where(and(eq(apiCache.projectId, projectId), eq(apiCache.endpoint, endpoint)))
          .orderBy(desc(apiCache.fetchedAt))
          .limit(1);
        return rows[0] ? mapCache(rows[0]) : null;
      },
      // raw_payload (the full vendor response) stays in the database: most of each row, and no list caller needs it. Use get() for one.
      async list(projectId, endpoint, limit) {
        const rows = await db
          .select({ id: apiCache.id, projectId: apiCache.projectId, endpoint: apiCache.endpoint, paramsHash: apiCache.paramsHash, params: apiCache.params, normalizedRows: apiCache.normalizedRows, normalizedMeta: apiCache.normalizedMeta, costUsd: apiCache.costUsd, source: apiCache.source, fetchedAt: apiCache.fetchedAt, expiresAt: apiCache.expiresAt })
          .from(apiCache)
          .where(and(eq(apiCache.projectId, projectId), eq(apiCache.endpoint, endpoint)))
          .orderBy(desc(apiCache.fetchedAt))
          .limit(limit);
        return rows.map((row) => mapCache({ ...row, rawPayload: {} }));
      },
      async listForProjects(projectIds, endpoints) {
        if (projectIds.length === 0 || endpoints.length === 0) return [];
        const rows = await db
          .select({
            id: apiCache.id,
            projectId: apiCache.projectId,
            endpoint: apiCache.endpoint,
            paramsHash: apiCache.paramsHash,
            params: apiCache.params,
            normalizedRows: apiCache.normalizedRows,
            normalizedMeta: apiCache.normalizedMeta,
            costUsd: apiCache.costUsd,
            source: apiCache.source,
            fetchedAt: apiCache.fetchedAt,
            expiresAt: apiCache.expiresAt,
          })
          .from(apiCache)
          .where(and(inArray(apiCache.projectId, [...projectIds]), inArray(apiCache.endpoint, [...endpoints])));
        return rows.map((row) => mapCache({ ...row, rawPayload: {} }));
      },
      async listByTarget(endpoint, target, limit) {
        const rows = await db
          .select({
            id: apiCache.id,
            projectId: apiCache.projectId,
            endpoint: apiCache.endpoint,
            paramsHash: apiCache.paramsHash,
            params: apiCache.params,
            normalizedRows: apiCache.normalizedRows,
            normalizedMeta: apiCache.normalizedMeta,
            costUsd: apiCache.costUsd,
            source: apiCache.source,
            fetchedAt: apiCache.fetchedAt,
            expiresAt: apiCache.expiresAt,
          })
          .from(apiCache)
          .where(and(eq(apiCache.endpoint, endpoint), sql`${apiCache.params}->>'target' = ${target}`))
          .orderBy(desc(apiCache.fetchedAt))
          .limit(limit);
        return rows.map((row) => mapCache({ ...row, rawPayload: {} }));
      },
      async upsert(entry) {
        const values = {
          projectId: entry.projectId,
          endpoint: entry.endpoint,
          paramsHash: entry.paramsHash,
          params: entry.params,
          rawPayload: entry.rawPayload,
          normalizedRows: entry.rows,
          normalizedMeta: entry.meta,
          costUsd: roundUsd(entry.costUsd).toFixed(6),
          source: entry.source,
          fetchedAt: entry.fetchedAt,
          expiresAt: entry.expiresAt,
        };
        const rows = await db
          .insert(apiCache)
          .values(values)
          .onConflictDoUpdate({
            target: [apiCache.projectId, apiCache.endpoint, apiCache.paramsHash],
            set: values,
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error("Could not store the cache entry.");
        return mapCache(row);
      },
    },
    spend: {
      async record(entry: SpendDraft) {
        const windowMs = entry.freshnessMs ?? 0;
        const priors =
          entry.paramsHash && entry.source === "live" && windowMs > 0
            ? (
                await db
                  .select()
                  .from(apiSpend)
                  .where(
                    and(
                      eq(apiSpend.projectId, entry.projectId),
                      eq(apiSpend.paramsHash, entry.paramsHash),
                      gte(apiSpend.createdAt, new Date(entry.createdAt.getTime() - windowMs)),
                    ),
                  )
                  .limit(20)
              ).map(mapSpend)
            : [];
        const annotated = annotateSpend(entry, priors);
        const rows = await db
          .insert(apiSpend)
          .values({
            projectId: annotated.projectId,
            endpoint: annotated.endpoint,
            cacheHit: annotated.cacheHit,
            stale: annotated.stale,
            budgetBlocked: annotated.budgetBlocked,
            costUsd: annotated.costState === "unknown" || annotated.costUsd === null ? null : roundUsd(annotated.costUsd).toFixed(6),
            costState: annotated.costState ?? "measured",
            estimatedCostUsd: roundUsd(annotated.estimatedCostUsd).toFixed(6),
            source: annotated.source,
            error: annotated.error,
            provider: annotated.provider ?? null,
            paramsHash: annotated.paramsHash ?? null,
            status: annotated.status ?? null,
            runId: annotated.runId ?? null,
            flag: annotated.flag ?? null,
            createdAt: annotated.createdAt,
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error("Could not record spend.");
        return mapSpend(row);
      },
      async reserve(input) {
        return db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`spend:${input.entry.projectId}`}::text))`);
          await retireStaleHolds(tx, input.entry.projectId, input.entry.createdAt);
          const totals = await tx
            .select({
            total: sql<string>`coalesce(sum(${countedAmountSql(false)}), 0)`,
          })
          .from(apiSpend)
          .where(
            and(
              eq(apiSpend.projectId, input.entry.projectId),
              eq(apiSpend.source, input.entry.source),
              gte(apiSpend.createdAt, input.monthStart),
              notCoveredByHoldSql(),
            ),
          );
          const spent = roundUsd(Number(totals[0]?.total ?? 0));
          const decision = evaluateBudget({
            monthlyBudgetUsd: input.monthlyBudgetUsd,
            monthSpendUsd: spent,
            estimateUsd: input.entry.estimatedCostUsd,
          });
          if (!decision.ok) return { ok: false as const, reason: decision.reason };
          const inserted = await tx
            .insert(apiSpend)
            .values({
              projectId: input.entry.projectId,
              endpoint: input.entry.endpoint,
              cacheHit: false,
              stale: false,
              budgetBlocked: false,
              costUsd: roundUsd(input.entry.estimatedCostUsd).toFixed(6),
              costState: "reserved",
              estimatedCostUsd: roundUsd(input.entry.estimatedCostUsd).toFixed(6),
              source: input.entry.source,
              error: null,
              provider: input.entry.provider ?? "dataforseo",
              paramsHash: input.entry.paramsHash ?? null,
              status: null,
              runId: input.entry.runId ?? null,
              flag: null,
              createdAt: input.entry.createdAt,
            })
            .returning();
          const row = inserted[0];
          if (!row) throw new Error("Could not reserve spend.");
          return { ok: true as const, id: row.id };
        });
      },
      async settle(id, patch) {
        const existing = await db.select().from(apiSpend).where(eq(apiSpend.id, id)).limit(1);
        const row = existing[0] ? mapSpend(existing[0]) : null;
        if (!row) return;
        const windowMs = patch.freshnessMs ?? 0;
        const priors =
          (patch.paramsHash ?? row.paramsHash) && row.source === "live" && windowMs > 0
            ? (
                await db
                  .select()
                  .from(apiSpend)
                  .where(
                    and(
                      eq(apiSpend.projectId, row.projectId),
                      eq(apiSpend.paramsHash, patch.paramsHash ?? row.paramsHash ?? ""),
                      gte(apiSpend.createdAt, new Date(row.createdAt.getTime() - windowMs)),
                    ),
                  )
                  .limit(20)
              )
                .map(mapSpend)
                .filter((entry) => entry.id !== row.id)
            : [];
        const annotated = annotateSpend(
          {
            ...row,
            costUsd: patch.costUsd,
            costState: patch.costState,
            error: patch.error,
            paramsHash: patch.paramsHash ?? row.paramsHash,
            status: patch.status ?? null,
            provider: patch.provider ?? row.provider,
            runId: patch.runId ?? row.runId,
            freshnessMs: patch.freshnessMs,
            intentional: patch.intentional,
          },
          priors,
        );
        await db
          .update(apiSpend)
          .set({
            costUsd: patch.costState === "unknown" || patch.costUsd === null ? null : roundUsd(patch.costUsd).toFixed(6),
            costState: patch.costState,
            error: patch.error,
            provider: annotated.provider ?? null,
            paramsHash: annotated.paramsHash ?? null,
            status: annotated.status ?? null,
            runId: annotated.runId ?? null,
            flag: annotated.flag ?? null,
            ...(patch.estimatedCostUsd != null ? { estimatedCostUsd: roundUsd(patch.estimatedCostUsd).toFixed(6) } : {}),
          })
          .where(eq(apiSpend.id, id));
      },
      async touchReservation(id, at) {
        await db.update(apiSpend).set({ createdAt: at }).where(and(eq(apiSpend.id, id), eq(apiSpend.costState, "reserved")));
      },
      async release(id) {
        await db.delete(apiSpend).where(and(eq(apiSpend.id, id), eq(apiSpend.costState, "reserved")));
      },
      async list(projectId, limit) {
        const rows = await db
          .select()
          .from(apiSpend)
          .where(eq(apiSpend.projectId, projectId))
          .orderBy(desc(apiSpend.createdAt))
          .limit(limit);
        return rows.map(mapSpend);
      },
      async billedFingerprints(projectId, since) {
        const rows = await db
          .select({ paramsHash: apiSpend.paramsHash })
          .from(apiSpend)
          .where(
            and(
              eq(apiSpend.projectId, projectId),
              eq(apiSpend.source, "live"),
              eq(apiSpend.cacheHit, false),
              eq(apiSpend.budgetBlocked, false),
              gte(apiSpend.createdAt, since),
              sql`${apiSpend.paramsHash} is not null`,
              or(inArray(apiSpend.status, ["ok", "aborted-after-send"]), eq(apiSpend.costState, "reserved")),
            ),
          );
        return rows.flatMap((row) => (row.paramsHash ? [row.paramsHash] : []));
      },
      async monthSpend(projectId, monthStart, source) {
        const rows = await db
          .select({
            total: sql<string>`coalesce(sum(${countedAmountSql()}), 0)`,
          })
          .from(apiSpend)
          .where(
            and(
              eq(apiSpend.projectId, projectId),
              eq(apiSpend.source, source),
              gte(apiSpend.createdAt, monthStart),
              notCoveredByHoldSql(),
            ),
          );
        return roundUsd(Number(rows[0]?.total ?? 0));
      },
      async summarizeByProject(monthStart) {
        const rows = await db
          .select({
            projectId: apiSpend.projectId,
            liveSpend: sql<string>`coalesce(sum(${confirmedAmountSql()}) filter (where ${apiSpend.source} = 'live' and ${apiSpend.cacheHit} = false and ${apiSpend.costState} <> 'reserved' and ${notCoveredByHoldSql()}), 0)`,
            unconfirmed: sql<string>`coalesce(sum(${apiSpend.estimatedCostUsd}) filter (where ${apiSpend.source} = 'live' and ${apiSpend.cacheHit} = false and ${unconfirmedAbortSql()} and ${notCoveredByHoldSql()}), 0)`,
            reservedSpend: sql<string>`coalesce(sum(${apiSpend.estimatedCostUsd}) filter (where ${apiSpend.source} = 'live' and ${apiSpend.costState} = 'reserved' and not (${staleRunHoldSql()}) and ${notCoveredByHoldSql()}), 0)`,
            mockSpend: sql<string>`coalesce(sum(${countedAmountSql()}) filter (where ${apiSpend.source} = 'mock' and ${apiSpend.cacheHit} = false and ${apiSpend.costState} <> 'reserved' and ${notCoveredByHoldSql()}), 0)`,
            cacheHits: sql<string>`coalesce(count(*) filter (where ${apiSpend.cacheHit} = true), 0)`,
            vendorCalls: sql<string>`coalesce(count(*) filter (where ${apiSpend.cacheHit} = false and ${apiSpend.source} in ('live', 'mock') and ${apiSpend.budgetBlocked} = false and ${apiSpend.error} is null and ${apiSpend.costState} <> 'reserved' and position(${RANK_402_RETRY_MARK}::text in coalesce(${apiSpend.error}, '')) = 0), 0)`,
            avoided: sql<string>`coalesce(sum(${apiSpend.estimatedCostUsd}) filter (where ${apiSpend.cacheHit} = true), 0)`,
          })
          .from(apiSpend)
          .where(gte(apiSpend.createdAt, monthStart))
          .groupBy(apiSpend.projectId);
        const summary = new Map<string, SpendSummary>();
        for (const row of rows) {
          summary.set(row.projectId, {
            liveSpendUsd: roundUsd(Number(row.liveSpend)),
            unconfirmedUsd: roundUsd(Number(row.unconfirmed)),
            reservedUsd: roundUsd(Number(row.reservedSpend)),
            mockSpendUsd: roundUsd(Number(row.mockSpend)),
            cacheHits: Number(row.cacheHits),
            vendorCalls: Number(row.vendorCalls),
            avoidedSpendUsd: roundUsd(Number(row.avoided)),
          });
        }
        return summary;
      },
      async latestCreatedAtByProject() {
        const rows = await db
          .select({
            projectId: apiSpend.projectId,
            latest: sql<Date>`max(${apiSpend.createdAt})`,
          })
          .from(apiSpend)
          .groupBy(apiSpend.projectId);
        const latest = new Map<string, Date>();
        for (const row of rows) {
          const value = row.latest instanceof Date ? row.latest : new Date(row.latest);
          if (!Number.isNaN(value.getTime())) latest.set(row.projectId, value);
        }
        return latest;
      },
      async monthBudgetStops(monthStart: Date, projectIds?: readonly string[]) {
        if (projectIds && projectIds.length === 0) return 0;
        const rows = await db
          .select({ total: sql<string>`count(*)` })
          .from(apiSpend)
          .where(
            and(
              gte(apiSpend.createdAt, monthStart),
              eq(apiSpend.budgetBlocked, true),
              projectIds ? inArray(apiSpend.projectId, [...projectIds]) : undefined,
            ),
          );
        return Number(rows[0]?.total ?? 0);
      },
      async findBilled(projectId: string, fingerprint: string, since: Date, options?: { includeReserved?: boolean }) {
        const settled = and(inArray(apiSpend.status, ["ok", "aborted-after-send"]), sql`${apiSpend.costState} <> 'reserved'`);
        const held = options?.includeReserved ? or(settled, eq(apiSpend.costState, "reserved")) : settled;
        const rows = await db
          .select()
          .from(apiSpend)
          .where(
            and(
              eq(apiSpend.projectId, projectId),
              eq(apiSpend.paramsHash, fingerprint),
              eq(apiSpend.source, "live"),
              eq(apiSpend.cacheHit, false),
              eq(apiSpend.budgetBlocked, false),
              gte(apiSpend.createdAt, since),
              held,
            ),
          )
          .orderBy(desc(apiSpend.createdAt))
          .limit(1);
        return rows[0] ? mapSpend(rows[0]) : null;
      },
      async claimLock(claim: PaidLockClaim) {
        const inserted = await db
          .insert(paidCallLocks)
          .values({
            projectId: claim.projectId,
            fingerprint: claim.fingerprint,
            endpoint: claim.endpoint,
            estimatedCostUsd: roundUsd(claim.estimatedCostUsd).toFixed(6),
            runId: claim.runId,
            acquiredAt: sql`now()`,
          })
          .onConflictDoNothing()
          .returning();
        if (!inserted[0]) return { ok: false as const };
        const acquiredAt = inserted[0].acquiredAt instanceof Date ? inserted[0].acquiredAt : new Date(inserted[0].acquiredAt);
        return { ok: true as const, acquiredAt };
      },
      async releaseLock(projectId: string, fingerprint: string, _acquiredAt: Date) {
        // The primary key is project and fingerprint. Matching acquired_at drops the row when
        // Postgres microseconds do not survive the round trip through a JavaScript Date.
        await db.delete(paidCallLocks).where(and(eq(paidCallLocks.projectId, projectId), eq(paidCallLocks.fingerprint, fingerprint)));
      },
      async expireStaleLock(claim: PaidLockClaim) {
        const stale = await db
          .delete(paidCallLocks)
          .where(
            and(
              eq(paidCallLocks.projectId, claim.projectId),
              eq(paidCallLocks.fingerprint, claim.fingerprint),
              sql`${paidCallLocks.acquiredAt} < now() - make_interval(secs => ${PAID_INFLIGHT_MS / 1000}::int)`,
            ),
          )
          .returning();
        const row = stale[0];
        if (!row) return;
        const already = await this.findBilled(claim.projectId, claim.fingerprint, row.acquiredAt, { includeReserved: true });
        if (already?.costState === "reserved") {
          await this.settle(already.id, {
            costUsd: null,
            costState: "unknown",
            error: "The paid call was still in flight after the provider window and was aborted after send. It was not bought again.",
            paramsHash: claim.fingerprint,
            status: "aborted-after-send",
            runId: row.runId,
          });
          return;
        }
        if (already) return;
        // A lock with no spend row can be a send from before the reservation-first deploy:
        // the request left, and the ledger row was written only after success. Keep one
        // unconfirmed row so the keyword is not bought again. It is not confirmed spend.
        await this.record({
          projectId: claim.projectId,
          endpoint: row.endpoint as SpendDraft["endpoint"],
          cacheHit: false,
          stale: false,
          budgetBlocked: false,
          costUsd: null,
          costState: "unknown",
          estimatedCostUsd: Number(row.estimatedCostUsd),
          source: "live",
          error: "The paid call was still in flight after the provider window and was aborted after send. It was not bought again.",
          provider: "dataforseo",
          paramsHash: claim.fingerprint,
          status: "aborted-after-send",
          runId: row.runId,
          createdAt: row.acquiredAt,
        });
      },
      async wasteForProject(projectId: string, monthStart: Date) {
        const rows = await db
          .select({
            total: sql<string>`coalesce(sum(case when ${apiSpend.costState} = 'unknown' or ${apiSpend.costState} = 'reserved' then ${apiSpend.estimatedCostUsd} else coalesce(${apiSpend.costUsd}, 0) end), 0)`,
          })
          .from(apiSpend)
          .where(and(eq(apiSpend.projectId, projectId), eq(apiSpend.source, "live"), staleWasteSql(), gte(apiSpend.createdAt, monthStart)));
        return roundUsd(Number(rows[0]?.total ?? 0));
      },
      async wasteByProject(monthStart: Date) {
        const rows = await db
          .select({
            projectId: apiSpend.projectId,
            total: sql<string>`coalesce(sum(case when ${apiSpend.costState} = 'unknown' or ${apiSpend.costState} = 'reserved' then ${apiSpend.estimatedCostUsd} else coalesce(${apiSpend.costUsd}, 0) end), 0)`,
          })
          .from(apiSpend)
          .where(and(eq(apiSpend.source, "live"), staleWasteSql(), gte(apiSpend.createdAt, monthStart)))
          .groupBy(apiSpend.projectId);
        const waste = new Map<string, number>();
        for (const row of rows) waste.set(row.projectId, roundUsd(Number(row.total)));
        return waste;
      },
      async monthTotals(projectId: string, monthStart: Date) {
        const amount = countedAmountSql();
        const confirmed = confirmedAmountSql();
        const live = sql`${apiSpend.source} = 'live' and ${apiSpend.cacheHit} = false and ${apiSpend.budgetBlocked} = false and ${apiSpend.costState} <> 'reserved' and ${notCoveredByHoldSql()} and position(${RANK_402_RETRY_MARK}::text in coalesce(${apiSpend.error}, '')) = 0`;
        const reserved = sql`${apiSpend.source} = 'live' and ${apiSpend.costState} = 'reserved' and not (${staleRunHoldSql()}) and ${notCoveredByHoldSql()}`;
        const [head, providers] = await Promise.all([
          db
            .select({
              liveUsd: sql<string>`coalesce(sum(${confirmed}) filter (where ${live}), 0)`,
              unconfirmedUsd: sql<string>`coalesce(sum(${apiSpend.estimatedCostUsd}) filter (where ${apiSpend.source} = 'live' and ${unconfirmedAbortSql()} and ${notCoveredByHoldSql()}), 0)`,
              reservedUsd: sql<string>`coalesce(sum(${apiSpend.estimatedCostUsd}) filter (where ${reserved}), 0)`,
              wastedUsd: sql<string>`coalesce(sum(${amount}) filter (where ${apiSpend.source} = 'live' and ${staleWasteSql()}), 0)`,
              cacheHits: sql<string>`coalesce(count(*) filter (where ${apiSpend.cacheHit} = true), 0)`,
            })
            .from(apiSpend)
            .where(and(eq(apiSpend.projectId, projectId), gte(apiSpend.createdAt, monthStart))),
          db
            .select({
              provider: sql<string>`coalesce(${apiSpend.provider}, 'dataforseo')`,
              liveUsd: sql<string>`coalesce(sum(${confirmed}), 0)`,
            })
            .from(apiSpend)
            .where(and(eq(apiSpend.projectId, projectId), gte(apiSpend.createdAt, monthStart), sql`${live}`))
            .groupBy(sql`coalesce(${apiSpend.provider}, 'dataforseo')`),
        ]);
        return {
          liveUsd: roundUsd(Number(head[0]?.liveUsd ?? 0)),
          unconfirmedUsd: roundUsd(Number(head[0]?.unconfirmedUsd ?? 0)),
          reservedUsd: roundUsd(Number(head[0]?.reservedUsd ?? 0)),
          wastedUsd: roundUsd(Number(head[0]?.wastedUsd ?? 0)),
          cacheHits: Number(head[0]?.cacheHits ?? 0),
          providers: providers
            .map((row) => ({ provider: row.provider, liveUsd: roundUsd(Number(row.liveUsd)) }))
            .sort((a, b) => b.liveUsd - a.liveUsd),
        };
      },
    },
    audits: createPostgresAuditStore(db),
    ranks: createPostgresRankStore(db),
    aeo: createPostgresAeoStore(db),
    gsc: research.gsc,
    keywordGaps: research.keywordGaps,
    content: createPostgresContentStore(),
    monthlyReports: createPostgresMonthlyReportStore(db),
    alerts: createPostgresAlertStore(db),
    disavow: createPostgresDisavowStore(db),
    local: createPostgresLocalStore(db),
  };
}
