import { randomUUID } from "node:crypto";
import type { DisavowDecision, DisavowStore } from "@/lib/store/types";

export function createMemoryDisavowStore() {
  const rows: DisavowDecision[] = [];
  const store: DisavowStore = {
    async list(projectId) {
      return rows.filter((row) => row.projectId === projectId).sort((a, b) => a.domainFrom.localeCompare(b.domainFrom));
    },
    async save(input) {
      const current = rows.find((row) => row.projectId === input.projectId && row.domainFrom === input.domainFrom);
      if (current) {
        current.spamScore = input.spamScore;
        current.decision = input.decision;
        current.updatedAt = input.updatedAt ?? new Date();
        return current;
      }
      const saved: DisavowDecision = {
        id: randomUUID(),
        projectId: input.projectId,
        domainFrom: input.domainFrom,
        spamScore: input.spamScore,
        decision: input.decision,
        updatedAt: input.updatedAt ?? new Date(),
      };
      rows.push(saved);
      return saved;
    },
  };
  return {
    store,
    drop(projectId: string) {
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        if (rows[index]?.projectId === projectId) rows.splice(index, 1);
      }
    },
  };
}
