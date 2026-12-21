import { countryIsoForLocation, llmCountryIsoSent } from "@/lib/aeo/request";
import type { LlmResponseEngine } from "@/lib/aeo/types";

const EXCERPT_LIMIT = 500;

export function provenanceSentence(input: {
  locationCode: number;
  languageCode: string;
  kind: "adapter" | "prompt_aio" | "grok" | "plain";
  engine?: LlmResponseEngine;
  route?: "gateway" | "direct";
}): string {
  const market = `Project market ${input.locationCode}/${input.languageCode}.`;
  if (input.kind === "grok" && input.route) {
    return `${market} Grok route ${input.route}. Country is not a request field on this route.`;
  }
  if (input.kind === "adapter" && input.engine === "gemini") {
    return `${market} The Gemini request did not send web_search_country_iso_code.`;
  }
  if (input.kind === "adapter" && input.engine) {
    const iso = llmCountryIsoSent(input.engine, input.locationCode);
    if (iso) return `${market} Request country ${iso}.`;
  }
  if (input.kind === "prompt_aio") {
    const iso = countryIsoForLocation(input.locationCode);
    if (iso) return `${market} Request country ${iso}.`;
  }
  return `${market} No ISO country was sent.`;
}

/** Answer text stays ahead of the provenance sentence. The sentence is kept whole. */
export function withProvenance(answer: string | null, sentence: string): string {
  const clean = (answer ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return sentence.slice(0, EXCERPT_LIMIT);
  const suffix = ` ${sentence}`;
  if (clean.length + suffix.length <= EXCERPT_LIMIT) return `${clean}${suffix}`;
  const room = Math.max(0, EXCERPT_LIMIT - suffix.length);
  const head = clean.slice(0, room).trimEnd();
  return head ? `${head}${suffix}` : sentence.slice(0, EXCERPT_LIMIT);
}
