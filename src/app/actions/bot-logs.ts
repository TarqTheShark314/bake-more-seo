"use server";

import { requireUser } from "@/lib/auth/guard";
import { parseBotLogVerified, type BotLogReport } from "@/lib/logs/parse";
import { nodeBotDns } from "@/lib/logs/verify";
import { getRuntime, isUuid } from "@/server/runtime";

const MAX_CHARS = 2_000_000;

export type BotLogState = { error: string | null; report: BotLogReport | null };

export async function parseBotLogAction(_prev: BotLogState, formData: FormData): Promise<BotLogState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found.", report: null };
  const project = await getRuntime().stores.projects.get(projectId);
  if (!project) return { error: "Project not found.", report: null };
  const text = String(formData.get("log") ?? "");
  if (text.length > MAX_CHARS) return { error: "That log is over 2,000,000 characters. It was not parsed.", report: null };
  return { error: null, report: await parseBotLogVerified(text, nodeBotDns()) };
}
