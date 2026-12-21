import { normalizeSeedList } from "@/lib/projects/niche";
import type { AeoIntent, AeoPromptDraft } from "@/lib/store/types";

export const MAX_AEO_PROMPTS = 40;

const INTENTS = new Set<AeoIntent>(["informational", "commercial", "transactional", "navigational"]);

export class AeoPromptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AeoPromptError";
  }
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function asIntent(value: AeoPromptDraft["intent"]): AeoIntent | null {
  if (value === null) return null;
  if (INTENTS.has(value)) return value;
  throw new AeoPromptError("Intent must be informational, commercial, transactional, or navigational.");
}

/** One buyer prompt per seed. The domain name is not used. */
export function defaultAeoPrompts(seeds: readonly string[]): AeoPromptDraft[] {
  return normalizeSeedList(seeds)
    .slice(0, 5)
    .map((seed) => ({ text: `What should a buyer know about ${seed}?`, intent: "commercial" as const, active: true }));
}

/** Validate and normalize a full prompt set. Throws before the caller writes. */
export function parseAeoPrompts(rows: AeoPromptDraft[]): AeoPromptDraft[] {
  if (rows.length > MAX_AEO_PROMPTS) throw new AeoPromptError("A project can store at most 40 prompts.");
  const parsed = rows.map((row) => {
    const text = normalizeText(row.text);
    if (!text) throw new AeoPromptError("Prompt text is required.");
    if (text.length > 500) throw new AeoPromptError("Prompt text must be 500 characters or fewer.");
    return { text, intent: asIntent(row.intent), active: row.active };
  });
  const seen = new Set<string>();
  for (const row of parsed) {
    const key = row.text.toLowerCase();
    if (seen.has(key)) throw new AeoPromptError("Prompt text is duplicated.");
    seen.add(key);
  }
  return parsed;
}
