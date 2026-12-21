"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/domains";
import { importClientPack, summarizeClientPack, type ClientPackRowResult } from "@/lib/projects/client-pack";
import { getRuntime } from "@/server/runtime";

export type ClientPackFormState = { error: string | null; summary: string | null; rows: ClientPackRowResult[] };

export async function importClientPackAction(_prev: ClientPackFormState, formData: FormData): Promise<ClientPackFormState> {
  await requireUser();
  const file = formData.get("file");
  let raw = "";
  if (file instanceof File && file.size > 0) {
    raw = await file.text();
  } else {
    raw = String(formData.get("pack") ?? "");
  }
  const write = formData.get("preview") !== "on";
  try {
    const rows = await importClientPack(getRuntime().stores, raw, { write });
    if (write) revalidatePath("/", "layout");
    return { error: null, summary: summarizeClientPack(rows), rows };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, summary: null, rows: [] };
    throw error;
  }
}
