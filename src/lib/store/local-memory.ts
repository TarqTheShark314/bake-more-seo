import { randomUUID } from "node:crypto";
import type { LocalLocation, LocalLocationDraft, LocalStore } from "@/lib/store/types";

export function createMemoryLocalStore() {
  const profiles = new Set<string>();
  const locations: LocalLocation[] = [];
  const store: LocalStore = {
    async isDealership(projectId) {
      return profiles.has(projectId);
    },
    async listDealershipIds() {
      return [...profiles];
    },
    async markDealership(projectId) {
      profiles.add(projectId);
    },
    async listLocations(projectId) {
      return locations.filter((row) => row.projectId === projectId).sort((a, b) => a.label.localeCompare(b.label));
    },
    async saveLocation(input: LocalLocationDraft) {
      const current = input.id ? locations.find((row) => row.id === input.id && row.projectId === input.projectId) : undefined;
      if (current) {
        Object.assign(current, input, { updatedAt: input.updatedAt ?? new Date() });
        return current;
      }
      const saved: LocalLocation = {
        id: input.id ?? randomUUID(),
        projectId: input.projectId,
        label: input.label,
        businessName: input.businessName,
        keyword: input.keyword,
        address: input.address,
        phone: input.phone,
        latitude: input.latitude,
        longitude: input.longitude,
        updatedAt: input.updatedAt ?? new Date(),
      };
      locations.push(saved);
      return saved;
    },
    async deleteLocation(projectId, id) {
      const index = locations.findIndex((row) => row.projectId === projectId && row.id === id);
      if (index < 0) return false;
      locations.splice(index, 1);
      return true;
    },
    async getLocation(projectId, id) {
      return locations.find((row) => row.projectId === projectId && row.id === id) ?? null;
    },
  };
  return {
    store,
    drop(projectId: string) {
      profiles.delete(projectId);
      for (let index = locations.length - 1; index >= 0; index -= 1) {
        if (locations[index]?.projectId === projectId) locations.splice(index, 1);
      }
    },
  };
}
