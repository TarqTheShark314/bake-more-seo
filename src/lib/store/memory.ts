import { randomUUID } from "node:crypto";
import { annotateSpend, PAID_INFLIGHT_MS, rowWasteUsd } from "@/lib/cost/ledger";
import { budgetedSpendUsd, confirmedSpendUsd, coveredByRunHold, evaluateBudget, isStaleRunHold, isUnconfirmedSpend, roundUsd, summarizeSpend, unconfirmedSpendUsd } from "@/lib/cost/money";
import { isOperatorRetryNote } from "@/lib/ranks/retry-mark";
import { withRankDefaults } from "@/lib/ranks/defaults";
import { createMemoryAlertStore } from "@/lib/store/alert-memory";
import { createMemoryAeoStore } from "@/lib/store/aeo-memory";
import { createMemoryDisavowStore } from "@/lib/store/disavow-memory";
import { createMemoryContentStore } from "@/lib/store/content-memory";
import { createMemoryMonthlyReportStore } from "@/lib/store/report-memory";
import { createMemoryLocalStore } from "@/lib/store/local-memory";
import { createMemoryAuditStore, withCrawlDefaults } from "@/lib/store/audit-memory";
import { SystemProjectConflict } from "@/lib/projects/system";
import { createMemoryRankStore } from "@/lib/store/rank-memory";
import { createMemoryResearchStores } from "@/lib/store/research-memory";
import type { CacheEntry, PaidLockClaim, Project, ProjectDraft, SpendDraft, SpendEntry, Stores } from "@/lib/store/types";

function targetOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const target = (params as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

export function createMemoryStores(): Stores & { spendRecords: SpendEntry[] } {
  const projects = new Map<string, Project>();
  const cache = new Map<string, CacheEntry>();
  const spendRecords: SpendEntry[] = [];
  const locks = new Map<string, { fingerprint: string; endpoint: PaidLockClaim["endpoint"]; estimatedCostUsd: number; runId: string | null; acquiredAt: Date }>();

  function retireStaleHolds(now: Date) {
    const cutoff = now.getTime() - PAID_INFLIGHT_MS;
    for (const row of [...spendRecords]) {
      if (row.costState !== "reserved" || row.createdAt.getTime() >= cutoff) continue;
      const siblings = row.runId ? spendRecords.some((other) => other !== row && other.runId === row.runId) : false;
      const ledgerKept = Boolean(row.paramsHash) || (row.error ?? "").includes("could not be saved");
      if (!row.paramsHash && !ledgerKept && siblings) {
        spendRecords.splice(spendRecords.indexOf(row), 1);
        continue;
      }
      if (!row.paramsHash && !ledgerKept) {
        row.costState = "measured";
        row.costUsd = 0;
        row.status = "failed";
        row.error = "The run ended before the call was sent.";
        continue;
      }
      row.costState = "unknown";
      row.costUsd = null;
      row.status = "aborted-after-send";
      row.flag = "aborted-after-send";
      if (!ledgerKept) row.error = "The paid call was still in flight after the provider window and was aborted after send. It was not bought again.";
    }
  }
  const audits = createMemoryAuditStore();
  const ranks = createMemoryRankStore();
  const aeo = createMemoryAeoStore();
  const research = createMemoryResearchStores();
  const content = createMemoryContentStore();
  const monthlyReports = createMemoryMonthlyReportStore();
  const alerts = createMemoryAlertStore();
  const disavow = createMemoryDisavowStore();
  const local = createMemoryLocalStore();

  function cacheMapKey(projectId: string, endpoint: string, paramsHash: string) {
    return `${projectId}:${endpoint}:${paramsHash}`;
  }

  return {
    spendRecords,
    projects: {
      async list() {
        return [...projects.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      },
      async get(id) {
        return projects.get(id) ?? null;
      },
      async create(draft: ProjectDraft) {
        const now = new Date();
        const project: Project = {
          id: randomUUID(),
          name: draft.name,
          primaryDomain: draft.primaryDomain,
          competitorDomains: draft.competitorDomains,
          monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
          ...withCrawlDefaults(draft),
          ...withRankDefaults(draft),
          systemKey: null,
          gscProperty: draft.gscProperty ?? null,
          seedKeywords: draft.seedKeywords ?? [],
          businessSummary: draft.businessSummary ?? null,
          hasPhysicalLocation: draft.hasPhysicalLocation ?? false,
          physicalAddress: draft.physicalAddress ?? null,
          physicalCity: draft.physicalCity ?? null,
          brandTerms: draft.brandTerms ?? [],
          competitorBrandTerms: draft.competitorBrandTerms ?? [],
          createdAt: now,
          updatedAt: now,
        };
        projects.set(project.id, project);
        return project;
      },
      async update(id, draft) {
        const current = projects.get(id);
        if (!current) return null;
        if (current.systemKey !== null) return null;
        const next: Project = {
          ...current,
          name: draft.name,
          primaryDomain: draft.primaryDomain,
          competitorDomains: draft.competitorDomains,
          monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
          ...withCrawlDefaults(draft, current),
          ...withRankDefaults(draft, current),
          systemKey: current.systemKey,
          gscProperty: draft.gscProperty === undefined ? current.gscProperty : draft.gscProperty,
          seedKeywords: draft.seedKeywords === undefined ? current.seedKeywords : draft.seedKeywords,
          businessSummary: draft.businessSummary === undefined ? current.businessSummary : draft.businessSummary,
          hasPhysicalLocation: draft.hasPhysicalLocation === undefined ? current.hasPhysicalLocation : draft.hasPhysicalLocation,
          physicalAddress: draft.physicalAddress === undefined ? current.physicalAddress : draft.physicalAddress,
          physicalCity: draft.physicalCity === undefined ? current.physicalCity : draft.physicalCity,
          brandTerms: draft.brandTerms === undefined ? current.brandTerms : draft.brandTerms,
          competitorBrandTerms: draft.competitorBrandTerms === undefined ? current.competitorBrandTerms : draft.competitorBrandTerms,
          updatedAt: new Date(),
        };
        projects.set(id, next);
        return next;
      },
      async delete(id) {
        const current = projects.get(id);
        if (current?.systemKey) return false;
        for (const [key, entry] of cache) {
          if (entry.projectId === id) cache.delete(key);
        }
        for (let i = spendRecords.length - 1; i >= 0; i -= 1) {
          if (spendRecords[i]?.projectId === id) spendRecords.splice(i, 1);
        }
        research.drop(id);
        content.drop(id);
        monthlyReports.drop(id);
        local.drop(id);
        audits.drop(id);
        ranks.drop(id);
        aeo.drop(id);
        alerts.drop(id);
        disavow.drop(id);
        return projects.delete(id);
      },
      async getBySystemKey(systemKey: string) {
        return [...projects.values()].find((project) => project.systemKey === systemKey) ?? null;
      },
      async getByGscProperty(gscProperty: string) {
        return [...projects.values()].find((project) => project.gscProperty === gscProperty) ?? null;
      },
      async insertSystemProject(draft) {
        if ([...projects.values()].some((project) => project.systemKey === draft.systemKey)) {
          throw new SystemProjectConflict();
        }
        const now = new Date();
        const defaults: ProjectDraft = {
          name: draft.name,
          primaryDomain: draft.primaryDomain,
          competitorDomains: draft.competitorDomains,
          monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
          crawlPageCap: draft.crawlPageCap,
        };
        const project: Project = {
          id: randomUUID(),
          name: draft.name,
          primaryDomain: draft.primaryDomain,
          competitorDomains: draft.competitorDomains,
          monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
          ...withCrawlDefaults(defaults),
          ...withRankDefaults(defaults),
          systemKey: draft.systemKey,
          gscProperty: null,
          seedKeywords: [],
          businessSummary: null,
          hasPhysicalLocation: false,
          physicalAddress: null,
          physicalCity: null,
          createdAt: now,
          updatedAt: now,
        };
        projects.set(project.id, project);
        return project;
      },
    },
    cache: {
      async get(projectId, endpoint, paramsHash) {
        return cache.get(cacheMapKey(projectId, endpoint, paramsHash)) ?? null;
      },
      async latest(projectId, endpoint) {
        const matches = [...cache.values()].filter((entry) => entry.projectId === projectId && entry.endpoint === endpoint);
        matches.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
        return matches[0] ?? null;
      },
      async list(projectId, endpoint, limit) {
        return [...cache.values()]
          .filter((entry) => entry.projectId === projectId && entry.endpoint === endpoint)
          .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())
          .slice(0, limit)
        .map((entry) => ({ ...entry, rawPayload: {} }));
      },
      async listForProjects(projectIds, endpoints) {
        const ids = new Set(projectIds);
        const names = new Set(endpoints);
        return [...cache.values()]
          .filter((entry) => ids.has(entry.projectId) && names.has(entry.endpoint))
          .map((entry) => ({ ...entry, rawPayload: {} }));
      },
      async listByTarget(endpoint, target, limit) {
        return [...cache.values()]
          .filter((entry) => entry.endpoint === endpoint && targetOf(entry.params) === target)
          .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())
          .slice(0, limit)
          .map((entry) => ({ ...entry, rawPayload: {} }));
      },
      async upsert(entry) {
        const key = cacheMapKey(entry.projectId, entry.endpoint, entry.paramsHash);
        const saved: CacheEntry = { ...entry, id: cache.get(key)?.id ?? entry.id ?? randomUUID() };
        cache.set(key, saved);
        return saved;
      },
    },
    spend: {
      async record(entry: SpendDraft) {
        const { freshnessMs, ...rest } = entry;
        const windowMs = freshnessMs ?? 0;
        const since = rest.createdAt.getTime() - windowMs;
        const priors =
          rest.paramsHash && rest.source === "live" && windowMs > 0
            ? spendRecords.filter(
                (row) => row.projectId === rest.projectId && row.paramsHash === rest.paramsHash && row.createdAt.getTime() >= since,
              )
            : [];
        const annotated = annotateSpend({ ...rest, freshnessMs }, priors);
        const saved: SpendEntry = {
          ...annotated,
          provider: annotated.provider ?? null,
          paramsHash: annotated.paramsHash ?? null,
          status: annotated.status ?? null,
          runId: annotated.runId ?? null,
          flag: annotated.flag ?? null,
          id: randomUUID(),
        };
        delete (saved as SpendDraft).freshnessMs;
        delete (saved as SpendDraft).intentional;
        spendRecords.push(saved);
        return saved;
      },
      async reserve(input) {
        retireStaleHolds(input.entry.createdAt);
        const spent = roundUsd(
          spendRecords
            .filter(
              (entry) =>
                entry.projectId === input.entry.projectId &&
                entry.source === input.entry.source &&
                entry.createdAt.getTime() >= input.monthStart.getTime() &&
                !coveredByRunHold(entry, spendRecords, input.entry.createdAt),
            )
            .reduce((sum, entry) => sum + budgetedSpendUsd(entry, input.entry.createdAt), 0),
        );
        const decision = evaluateBudget({
          monthlyBudgetUsd: input.monthlyBudgetUsd,
          monthSpendUsd: spent,
          estimateUsd: input.entry.estimatedCostUsd,
        });
        if (!decision.ok) return { ok: false, reason: decision.reason };
        const saved: SpendEntry = {
          ...input.entry,
          id: randomUUID(),
          costUsd: input.entry.estimatedCostUsd,
          costState: "reserved",
          budgetBlocked: false,
          error: null,
        };
        spendRecords.push(saved);
        return { ok: true, id: saved.id };
      },
      async settle(id, patch) {
        const row = spendRecords.find((entry) => entry.id === id);
        if (!row) return;
        const windowMs = patch.freshnessMs ?? 0;
        const since = row.createdAt.getTime() - windowMs;
        const priors =
          (patch.paramsHash ?? row.paramsHash) && row.source === "live" && windowMs > 0
            ? spendRecords.filter(
                (entry) =>
                  entry.id !== row.id &&
                  entry.projectId === row.projectId &&
                  entry.paramsHash === (patch.paramsHash ?? row.paramsHash) &&
                  entry.createdAt.getTime() >= since,
              )
            : [];
        const annotated = annotateSpend(
          {
            ...row,
            costUsd: patch.costUsd,
            costState: patch.costState,
            error: patch.error,
            paramsHash: patch.paramsHash ?? row.paramsHash,
            status: patch.status ?? row.status,
            provider: patch.provider ?? row.provider,
            runId: patch.runId ?? row.runId,
            freshnessMs: patch.freshnessMs,
            intentional: patch.intentional,
          },
          priors,
        );
        row.costUsd = patch.costUsd;
        if (patch.estimatedCostUsd != null) row.estimatedCostUsd = patch.estimatedCostUsd;
        row.costState = patch.costState;
        row.error = patch.error;
        row.paramsHash = annotated.paramsHash ?? null;
        row.status = annotated.status ?? null;
        row.provider = annotated.provider ?? null;
        row.runId = annotated.runId ?? null;
        row.flag = annotated.flag ?? null;
      },
      async touchReservation(id, at) {
        const row = spendRecords.find((entry) => entry.id === id && entry.costState === "reserved");
        if (row) row.createdAt = at;
      },
      async release(id) {
        const index = spendRecords.findIndex((entry) => entry.id === id && entry.costState === "reserved");
        if (index >= 0) spendRecords.splice(index, 1);
      },
      async list(projectId, limit) {
        return spendRecords
          .filter((entry) => entry.projectId === projectId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, limit);
      },
      async billedFingerprints(projectId, since) {
        const hashes = new Set<string>();
        for (const entry of spendRecords) {
          if (entry.projectId !== projectId || entry.source !== "live" || entry.cacheHit || entry.budgetBlocked) continue;
          if (!entry.paramsHash || entry.createdAt.getTime() < since.getTime()) continue;
          const sent = entry.status === "ok" || entry.status === "aborted-after-send" || entry.costState === "reserved";
          if (sent) hashes.add(entry.paramsHash);
        }
        return [...hashes];
      },
      async monthSpend(projectId: string, monthStart: Date, source: "live" | "mock") {
        return roundUsd(
          spendRecords
            .filter(
              (entry) =>
                entry.projectId === projectId &&
                entry.source === source &&
                entry.createdAt.getTime() >= monthStart.getTime() &&
                !isOperatorRetryNote(entry.error) &&
                !coveredByRunHold(entry, spendRecords),
            )
            .reduce((sum, entry) => sum + budgetedSpendUsd(entry), 0),
        );
      },
      async summarizeByProject(monthStart: Date) {
        const ids = new Set(spendRecords.map((entry) => entry.projectId));
        const summary = new Map<string, ReturnType<typeof summarizeSpend>>();
        for (const id of ids) {
          summary.set(
            id,
            summarizeSpend(
              spendRecords.filter((entry) => entry.projectId === id),
              monthStart,
            ),
          );
        }
        return summary;
      },
      async latestCreatedAtByProject() {
        const latest = new Map<string, Date>();
        for (const entry of spendRecords) {
          const current = latest.get(entry.projectId);
          if (!current || entry.createdAt.getTime() > current.getTime()) latest.set(entry.projectId, entry.createdAt);
        }
        return latest;
      },
      async monthBudgetStops(monthStart: Date, projectIds?: readonly string[]) {
        const allowed = projectIds ? new Set(projectIds) : null;
        return spendRecords.filter((entry) => {
          if (!entry.budgetBlocked || entry.createdAt.getTime() < monthStart.getTime()) return false;
          if (allowed && !allowed.has(entry.projectId)) return false;
          return true;
        }).length;
      },
      async findBilled(projectId: string, fingerprint: string, since: Date, options?: { includeReserved?: boolean }) {
        return (
          spendRecords
            .filter(
              (entry) =>
                entry.projectId === projectId &&
                entry.paramsHash === fingerprint &&
                entry.source === "live" &&
                !entry.cacheHit &&
                !entry.budgetBlocked &&
                entry.createdAt.getTime() >= since.getTime() &&
                ((entry.costState !== "reserved" && (entry.status === "ok" || entry.status === "aborted-after-send")) ||
                  (options?.includeReserved === true && entry.costState === "reserved")),
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
        );
      },
      async claimLock(claim: PaidLockClaim) {
        const key = `${claim.projectId}\u0000${claim.fingerprint}`;
        const existing = locks.get(key);
        if (existing && claim.now.getTime() - existing.acquiredAt.getTime() < PAID_INFLIGHT_MS) return { ok: false as const };
        locks.set(key, {
          fingerprint: claim.fingerprint,
          endpoint: claim.endpoint,
          estimatedCostUsd: claim.estimatedCostUsd,
          runId: claim.runId,
          acquiredAt: claim.now,
        });
        return { ok: true as const, acquiredAt: claim.now };
      },
      async releaseLock(projectId: string, fingerprint: string, _acquiredAt: Date) {
        locks.delete(`${projectId}\u0000${fingerprint}`);
      },
      async expireStaleLock(claim: PaidLockClaim) {
        const key = `${claim.projectId}\u0000${claim.fingerprint}`;
        const existing = locks.get(key);
        if (!existing || claim.now.getTime() - existing.acquiredAt.getTime() < PAID_INFLIGHT_MS) return;
        locks.delete(key);
        const already = await this.findBilled(claim.projectId, claim.fingerprint, existing.acquiredAt, { includeReserved: true });
        if (already?.costState === "reserved") {
          await this.settle(already.id, {
            costUsd: null,
            costState: "unknown",
            error: "The paid call was still in flight after the provider window and was aborted after send. It was not bought again.",
            paramsHash: claim.fingerprint,
            status: "aborted-after-send",
            runId: existing.runId,
          });
          return;
        }
        if (already) return;
        await this.record({
          projectId: claim.projectId,
          endpoint: existing.endpoint,
          cacheHit: false,
          stale: false,
          budgetBlocked: false,
          costUsd: null,
          costState: "unknown",
          estimatedCostUsd: existing.estimatedCostUsd,
          source: "live",
          error: "The paid call was still in flight after the provider window and was aborted after send. It was not bought again.",
          provider: "dataforseo",
          paramsHash: claim.fingerprint,
          status: "aborted-after-send",
          runId: existing.runId,
          createdAt: existing.acquiredAt,
        });
      },
      async wasteForProject(projectId: string, monthStart: Date) {
        return roundUsd(
          spendRecords
            .filter((entry) => entry.projectId === projectId)
            .reduce((sum, entry) => sum + rowWasteUsd(entry, monthStart), 0),
        );
      },
      async wasteByProject(monthStart: Date) {
        const waste = new Map<string, number>();
        for (const entry of spendRecords) {
          const amount = rowWasteUsd(entry, monthStart);
          if (amount === 0) continue;
          waste.set(entry.projectId, roundUsd((waste.get(entry.projectId) ?? 0) + amount));
        }
        return waste;
      },
      async monthTotals(projectId: string, monthStart: Date) {
        const rows = spendRecords.filter((entry) => entry.projectId === projectId && entry.createdAt.getTime() >= monthStart.getTime());
        let liveUsd = 0;
        let unconfirmedUsd = 0;
        let cacheHits = 0;
        const byProvider = new Map<string, number>();
        for (const row of rows) {
          if (row.cacheHit) cacheHits += 1;
          if (row.source !== "live" || row.cacheHit || row.budgetBlocked || row.costState === "reserved") continue;
          if (isUnconfirmedSpend(row)) {
            unconfirmedUsd = roundUsd(unconfirmedUsd + unconfirmedSpendUsd(row));
            continue;
          }
          const amount = confirmedSpendUsd(row);
          liveUsd = roundUsd(liveUsd + amount);
          const provider = row.provider ?? "dataforseo";
          byProvider.set(provider, roundUsd((byProvider.get(provider) ?? 0) + amount));
        }
        return {
          liveUsd,
          unconfirmedUsd,
          reservedUsd: roundUsd(
            rows
              .filter((row) => row.costState === "reserved" && !isStaleRunHold(row) && !coveredByRunHold(row, rows))
              .reduce((sum, row) => sum + row.estimatedCostUsd, 0),
          ),
          wastedUsd: roundUsd(rows.reduce((sum, row) => sum + rowWasteUsd(row, monthStart), 0)),
          cacheHits,
          providers: [...byProvider.entries()].map(([provider, amount]) => ({ provider, liveUsd: amount })).sort((a, b) => b.liveUsd - a.liveUsd),
        };
      },
    },
    audits: audits.store,
    ranks: ranks.store,
    aeo: aeo.store,
    gsc: research.gsc,
    keywordGaps: research.keywordGaps,
    content: content.store,
    monthlyReports: monthlyReports.store,
    alerts: alerts.store,
    disavow: disavow.store,
    local: local.store,
  };
}

