import type { LlmResponseEngine } from "@/lib/aeo/types";

/**
 * DataForSEO location codes we already offer, mapped to ISO 3166-1 alpha-2.
 * LLM Responses do not take location_code. Country is a separate optional field,
 * and only on the engines whose live schema lists it.
 */
const LOCATION_ISO: Record<number, string> = {
  2840: "US",
  2826: "GB",
  2124: "CA",
  2036: "AU",
  2356: "IN",
  2276: "DE",
  2250: "FR",
  2724: "ES",
  2528: "NL",
  2076: "BR",
};

/** Claude's published allow-list for web_search_country_iso_code. */
const CLAUDE_COUNTRIES = new Set([
  "AR", "AT", "AU", "BE", "BR", "CA", "CH", "CL", "CN", "DE", "DK", "ES", "FI", "FR", "GB", "HK", "ID", "IN", "IT", "JP", "KR", "MX", "MY", "NL", "NO", "NZ", "PH", "PL", "PT", "RU", "SA", "SE", "TR", "TW", "US", "ZA",
]);

export function countryIsoForLocation(locationCode: number): string | null {
  return LOCATION_ISO[locationCode] ?? null;
}

/** ISO sent on the LLM Responses body, or null when that engine omits the field. */
export function llmCountryIsoSent(engine: LlmResponseEngine, locationCode: number): string | null {
  const iso = countryIsoForLocation(locationCode);
  if (!iso || engine === "gemini") return null;
  if (engine === "claude" && !CLAUDE_COUNTRIES.has(iso)) return null;
  return iso;
}

/**
 * Fields each live LLM Responses endpoint accepts, from the DataForSEO docs
 * fetched 2026-11-23. A key that is not in that engine's list is omitted.
 * Gemini's list does not include web_search_country_iso_code. Sending it
 * returns Invalid Field: 'web_search_country_iso_code' and the task is rejected.
 *
 * ChatGPT and Claude accept the country field only together with web_search true.
 * ChatGPT does not accept it on o3-mini, o1-pro, or o1. Claude accepts only its
 * published country allow-list, and its temperature maximum is 1.
 * Perplexity has no web_search boolean. The country field is only for Sonar models.
 * temperature and top_p are not sent together. Language stays on LLM Mentions.
 */
const ENGINE_FIELDS: Record<LlmResponseEngine, readonly string[]> = {
  chatgpt: ["user_prompt", "model_name", "max_output_tokens", "temperature", "web_search", "web_search_country_iso_code"],
  perplexity: ["user_prompt", "model_name", "max_output_tokens", "temperature", "web_search_country_iso_code"],
  gemini: ["user_prompt", "model_name", "max_output_tokens", "temperature", "web_search"],
  claude: ["user_prompt", "model_name", "max_output_tokens", "temperature", "web_search", "web_search_country_iso_code"],
};

const TEMPERATURE_MAX: Record<LlmResponseEngine, number> = {
  chatgpt: 2,
  perplexity: 1.9,
  gemini: 2,
  claude: 1,
};

const CHATGPT_COUNTRY_BLOCKED = /^(o3-mini|o1-pro|o1)(-|$)/i;

export function llmResponseTaskBody(input: {
  engine: LlmResponseEngine;
  userPrompt: string;
  modelName: string;
  locationCode: number;
}): Record<string, unknown> {
  const temperature = Math.min(0.2, TEMPERATURE_MAX[input.engine]);
  const body: Record<string, unknown> = {
    user_prompt: input.userPrompt,
    model_name: input.modelName,
    max_output_tokens: 512,
    temperature,
  };
  const iso = countryIsoForLocation(input.locationCode);
  if (input.engine === "gemini") {
    body.web_search = true;
  } else if (input.engine === "perplexity") {
    if (iso && /sonar/i.test(input.modelName)) body.web_search_country_iso_code = iso;
  } else {
    body.web_search = true;
    const countryAllowed =
      input.engine === "chatgpt"
        ? Boolean(iso) && !CHATGPT_COUNTRY_BLOCKED.test(input.modelName)
        : Boolean(iso) && CLAUDE_COUNTRIES.has(iso ?? "");
    if (countryAllowed && iso) body.web_search_country_iso_code = iso;
  }
  return pickEngineFields(input.engine, body);
}

function pickEngineFields(engine: LlmResponseEngine, body: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set(ENGINE_FIELDS[engine]);
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) continue;
    picked[key] = body[key];
  }
  if (engine === "gemini") delete picked.web_search_country_iso_code;
  if (engine === "perplexity") delete picked.web_search;
  if ((engine === "chatgpt" || engine === "claude") && picked.web_search !== true) {
    delete picked.web_search_country_iso_code;
  }
  return picked;
}
