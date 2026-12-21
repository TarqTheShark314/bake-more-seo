import { and, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { localLocations, localProfiles } from "@/db/schema";
import type { LocalLocation, LocalLocationDraft, LocalStore } from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;

function num(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function mapLocation(row: typeof localLocations.$inferSelect): LocalLocation {
  return {
    id: row.id,
    projectId: row.projectId,
    label: row.label,
    businessName: row.businessName,
    keyword: row.keyword,
    address: row.address,
    phone: row.phone,
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    updatedAt: row.updatedAt,
  };
}

export function createPostgresLocalStore(db: Database): LocalStore {
  return {
    async isDealership(projectId) {
      const rows = await db.select().from(localProfiles).where(eq(localProfiles.projectId, projectId)).limit(1);
      return rows.length > 0;
    },
    async listDealershipIds() {
      const rows = await db.select({ projectId: localProfiles.projectId }).from(localProfiles);
      return rows.map((row) => row.projectId);
    },
    async markDealership(projectId, now = new Date()) {
      await db.insert(localProfiles).values({ projectId, kind: "dealership", createdAt: now }).onConflictDoNothing();
    },
    async listLocations(projectId) {
      const rows = await db.select().from(localLocations).where(eq(localLocations.projectId, projectId));
      return rows.map(mapLocation).sort((a, b) => a.label.localeCompare(b.label));
    },
    async saveLocation(input: LocalLocationDraft) {
      const updatedAt = input.updatedAt ?? new Date();
      const values = {
        projectId: input.projectId,
        label: input.label,
        businessName: input.businessName,
        keyword: input.keyword,
        address: input.address,
        phone: input.phone,
        latitude: input.latitude.toFixed(6),
        longitude: input.longitude.toFixed(6),
        updatedAt,
      };
      if (input.id) {
        const rows = await db
          .update(localLocations)
          .set(values)
          .where(and(eq(localLocations.id, input.id), eq(localLocations.projectId, input.projectId)))
          .returning();
        if (rows[0]) return mapLocation(rows[0]);
      }
      const rows = await db.insert(localLocations).values(values).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the location.");
      return mapLocation(row);
    },
    async deleteLocation(projectId, id) {
      const rows = await db.delete(localLocations).where(and(eq(localLocations.projectId, projectId), eq(localLocations.id, id))).returning({ id: localLocations.id });
      return rows.length > 0;
    },
    async getLocation(projectId, id) {
      const rows = await db
        .select()
        .from(localLocations)
        .where(and(eq(localLocations.projectId, projectId), eq(localLocations.id, id)))
        .limit(1);
      return rows[0] ? mapLocation(rows[0]) : null;
    },
  };
}
