"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/domains";
import { VendorError } from "@/lib/dataforseo/types";
import { runLocalCheck } from "@/lib/local/run";
import { projectShowsLocal } from "@/lib/nav/sidebar";
import { getRuntime, isUuid } from "@/server/runtime";

export type LocalFormState = { error: string | null };

async function localToolsOpen(projectId: string): Promise<boolean> {
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null) return false;
  const dealership = await runtime.stores.local.isDealership(projectId);
  return projectShowsLocal({ dealership, hasPhysicalLocation: project.hasPhysicalLocation });
}

function required(formData: FormData, key: string): string {
  const text = String(formData.get(key) ?? "").trim().replace(/\s+/g, " ");
  if (text.length < 2) throw new DomainError("Each location needs a label, business name, keyword, address, and phone.");
  return text;
}

function coordinateError(latitude: number, longitude: number): string | null {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return "Enter a latitude between -90 and 90 and a longitude between -180 and 180.";
  }
  return null;
}

export async function markDealershipAction(_prev: LocalFormState, formData: FormData): Promise<LocalFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null) return { error: "Choose a client project." };
  await runtime.stores.local.markDealership(projectId);
  revalidatePath(`/projects/${projectId}/local`);
  return { error: null };
}

async function existingLocationId(runtime: ReturnType<typeof getRuntime>, projectId: string, label: string): Promise<string | undefined> {
  const wanted = label.trim().toLowerCase();
  if (!wanted) return undefined;
  const rows = await runtime.stores.local.listLocations(projectId);
  return rows.find((row) => row.label.trim().toLowerCase() === wanted)?.id;
}

export async function saveLocationAction(_prev: LocalFormState, formData: FormData): Promise<LocalFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found." };
  const runtime = getRuntime();
  if (!(await localToolsOpen(projectId))) {
    return { error: "Mark this project as a dealership or add a physical location before saving a location." };
  }
  const rawLatitude = String(formData.get("latitude") ?? "").trim();
  const rawLongitude = String(formData.get("longitude") ?? "").trim();
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  const coordinates = !rawLatitude || !rawLongitude || (latitude === 0 && longitude === 0)
    ? "Enter the location's latitude and longitude. The map-pack check searches from that point."
    : coordinateError(latitude, longitude);
  if (coordinates) return { error: coordinates };
  try {
    await runtime.stores.local.saveLocation({
      id: await existingLocationId(runtime, projectId, String(formData.get("label") ?? "")),
      projectId,
      label: required(formData, "label"),
      businessName: required(formData, "businessName"),
      keyword: required(formData, "keyword"),
      address: required(formData, "address"),
      phone: required(formData, "phone"),
      latitude,
      longitude,
    });
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/projects/${projectId}/local`);
  return { error: null };
}

export async function runLocalCheckAction(_prev: LocalFormState, formData: FormData): Promise<LocalFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const locationId = String(formData.get("locationId") ?? "");
  if (!isUuid(projectId) || !isUuid(locationId)) return { error: "Location not found." };
  const runtime = getRuntime();
  if (runtime.config.mode === "misconfigured") return { error: runtime.config.message };
  if (!(await localToolsOpen(projectId))) {
    return { error: "Mark this project as a dealership or add a physical location before running a check." };
  }
  const location = await runtime.stores.local.getLocation(projectId, locationId);
  if (!location) return { error: "Location not found." };
  if (location.latitude === 0 && location.longitude === 0) {
    return { error: "This location has no coordinates. Save it again with its latitude and longitude." };
  }
  try {
    const result = await runLocalCheck({ stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource }, location);
    const failure = [result.gbp, result.citations, result.map].find((item) => item.error);
    if (failure?.error) return { error: failure.error };
  } catch (error) {
    if (error instanceof DomainError || error instanceof VendorError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/projects/${projectId}/local`);
  return { error: null };
}

export async function deleteLocationAction(_prev: LocalFormState, formData: FormData): Promise<LocalFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const locationId = String(formData.get("locationId") ?? "");
  if (!isUuid(projectId) || !isUuid(locationId)) return { error: "Location not found." };
  const removed = await getRuntime().stores.local.deleteLocation(projectId, locationId);
  if (!removed) return { error: "Location not found." };
  revalidatePath(`/projects/${projectId}/local`);
  return { error: null };
}
