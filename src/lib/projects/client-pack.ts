import { DomainError, normalizeDomain } from "@/lib/domains";
import { DEFAULT_MARKET, parseMarket } from "@/lib/markets";
import { DEFAULT_MONTHLY_API_BUDGET_USD } from "@/lib/projects/budget";
import { parseBusinessSummary, parseSeedKeywords } from "@/lib/projects/validation";
import { isPlaceholderCompetitor, realCompetitorDomains } from "@/lib/projects/setup";
import type { Project, Stores } from "@/lib/store/types";

/**
 * Client pack columns. Blank cells leave the stored value. Nothing is invented from the domain.
 *
 * CSV header (order flexible):
 * domain, name, business_summary, seed_keywords, competitors, location_code, language_code, market, notes
 *
 * seed_keywords and competitors use `|` between values.
 * market is `locationCode:languageCode` (for example `2840:en`) and wins over the two code columns.
 *
 * JSON is `{ "clients": [ { ...same keys... } ] }` or a bare array.
 * seed_keywords and competitors may be arrays. notes is returned on the row and is not stored.
 */

const MAX_ROWS = 200;
const MAX_CHARS = 500_000;
const MAX_COMPETITORS = 10;

export type ClientPackFields = {
  domain: string;
  name: string | null;
  businessSummary: string | null;
  seedKeywords: string[] | null;
  competitors: string[] | null;
  locationCode: number | null;
  languageCode: string | null;
  notes: string | null;
};

export type ClientPackRowResult = {
  domain: string;
  action: "created" | "updated" | "preview" | "error";
  message: string;
  notes: string | null;
};

const HEADER_ALIASES: Record<string, string> = {
  domain: "domain",
  primary_domain: "domain",
  website: "domain",
  url: "domain",
  target: "domain",
  root_domain: "domain",
  name: "name",
  project: "name",
  project_name: "name",
  business_summary: "business_summary",
  summary: "business_summary",
  description: "business_summary",
  seed_keywords: "seed_keywords",
  seeds: "seed_keywords",
  keywords: "seed_keywords",
  competitors: "competitors",
  competitor_domains: "competitors",
  location_code: "location_code",
  language_code: "language_code",
  market: "market",
  location: "location",
  notes: "notes",
  note: "notes",
};

const LOCATION_MARKETS: Record<string, string> = {
  "united states": "2840:en",
  usa: "2840:en",
  us: "2840:en",
  "united kingdom": "2826:en",
  uk: "2826:en",
  canada: "2124:en",
  australia: "2036:en",
};

const DOMAIN_HEADERS = new Set(["domain", "primary_domain", "website", "url", "target", "root_domain"]);

type RawRow = Record<string, unknown>;

function isRecord(value: unknown): value is RawRow {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cell(row: RawRow, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in row) return row[key];
  }
  return undefined;
}

function textOrNull(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function listField(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) {
    const items = value.map((item) => String(item).trim()).filter(Boolean);
    return items.length > 0 ? items : null;
  }
  const text = String(value).trim();
  if (!text) return null;
  const items = text
    .split(/[|\n;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : null;
}

function headerKey(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export type ClientPackItem =
  | { line: number; fields: ClientPackFields }
  | { line: number; error: string; domain: string };

/** Structural problems throw. A bad row is returned so the rest of a bulk file can still import. */
export function readClientPack(raw: string): ClientPackItem[] {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) throw new DomainError("Paste a CSV or JSON client pack.");
  if (text.length > MAX_CHARS) throw new DomainError("Client pack is too large.");
  const rows = text.startsWith("{") || text.startsWith("[") ? parseJsonPack(text) : parseCsvPack(text);
  if (rows.length < 1) throw new DomainError("Client pack has no rows.");
  if (rows.length > MAX_ROWS) throw new DomainError(`Import at most ${MAX_ROWS} clients at a time.`);
  return rows.map((row, index) => {
    try {
      return { line: index + 1, fields: normalizeRow(row) };
    } catch (error) {
      const message = error instanceof DomainError ? error.message : "This row could not be read.";
      return { line: index + 1, error: message, domain: textOrNull(cell(row, "domain", "primary_domain", "website", "url", "target", "root_domain")) ?? `row ${index + 1}` };
    }
  });
}

export function parseClientPack(raw: string): ClientPackFields[] {
  const items = readClientPack(raw);
  const bad = items.find((item) => "error" in item);
  if (bad && "error" in bad) throw new DomainError(bad.error);
  return items.flatMap((item) => ("fields" in item ? [item.fields] : []));
}

export function summarizeClientPack(rows: ClientPackRowResult[]): string {
  const counts = { created: 0, updated: 0, preview: 0, error: 0 };
  for (const row of rows) counts[row.action] += 1;
  const parts = [
    counts.created ? `${counts.created} created` : "",
    counts.updated ? `${counts.updated} updated` : "",
    counts.preview ? `${counts.preview} previewed` : "",
    counts.error ? `${counts.error} error${counts.error === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return parts.join(", ");
}

function parseJsonPack(text: string): RawRow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DomainError("Client pack JSON could not be read.");
  }
  const list = Array.isArray(parsed) ? parsed : isRecord(parsed) ? parsed.clients ?? parsed.projects ?? parsed.rows : null;
  if (!Array.isArray(list)) throw new DomainError("JSON pack must be an array or an object with a clients array.");
  return list.map((row, index) => {
    if (!isRecord(row)) throw new DomainError(`Row ${index + 1} is not an object.`);
    return canonicalizeRow(row);
  });
}

function canonicalizeRow(row: RawRow): RawRow {
  const next: RawRow = {};
  for (const [key, value] of Object.entries(row)) {
    const canonical = HEADER_ALIASES[headerKey(key)] ?? key;
    if (next[canonical] === undefined || textOrNull(next[canonical]) === null) next[canonical] = value;
  }
  return next;
}

function parseCsvPack(text: string): RawRow[] {
  const table = parseCsv(text).filter((line) => line.some((cell) => cell.trim() !== ""));
  const headerIndex = table.findIndex((line) => line.some((cell) => DOMAIN_HEADERS.has(headerKey(cell))));
  if (headerIndex < 0 || headerIndex > 7) throw new DomainError("CSV pack needs a domain column.");
  const keys = table[headerIndex]!.map((item) => HEADER_ALIASES[headerKey(item)] ?? headerKey(item));
  const body = table.slice(headerIndex + 1);
  return body.map((line) => {
    const row: RawRow = {};
    keys.forEach((key, index) => {
      if (!key) return;
      const value = line[index] ?? "";
      if (row[key] === undefined || textOrNull(row[key]) === null) row[key] = value;
    });
    return row;
  });
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          value += '"';
          index += 1;
        } else quoted = false;
      } else value += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      row.push(value);
      value = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
      continue;
    }
    value += char;
  }
  if (quoted) throw new DomainError("CSV pack has an unterminated quote.");
  if (value.length > 0 || row.length > 0) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function neutralizeFormula<T extends string | null>(value: T): T {
  if (value === null) return value;
  if (/^[=+\-@\t\r]/.test(value)) return `'${value}` as T;
  return value;
}

function normalizeRow(row: RawRow): ClientPackFields {
  const domainRaw = textOrNull(cell(row, "domain", "primary_domain", "primaryDomain", "website", "url", "target", "root_domain"));
  if (!domainRaw) throw new DomainError("Each row needs a domain.");
  const domain = normalizeDomain(domainRaw);
  const marketRaw = textOrNull(cell(row, "market"));
  let locationCode: number | null = null;
  let languageCode: string | null = null;
  if (marketRaw) {
    const market = parseMarket(marketRaw);
    if (!market) throw new DomainError(`"${domain}" has a market that is not in the list. Use a value like 2840:en.`);
    locationCode = market.locationCode;
    languageCode = market.languageCode;
  } else {
    const locationRaw = textOrNull(cell(row, "location_code", "locationCode"));
    const languageRaw = textOrNull(cell(row, "language_code", "languageCode"));
    if (locationRaw || languageRaw) {
      if (!locationRaw || !languageRaw) throw new DomainError(`"${domain}" needs both location_code and language_code.`);
      if (!/^\d+$/.test(locationRaw)) throw new DomainError(`"${domain}" has a location_code that is not a number.`);
      const market = parseMarket(`${locationRaw}:${languageRaw}`);
      if (!market) throw new DomainError(`"${domain}" has a market that is not in the list. Use a value like 2840:en.`);
      locationCode = market.locationCode;
      languageCode = market.languageCode;
    }
  }
  const locationLabel = textOrNull(cell(row, "location"));
  if (locationCode === null && locationLabel) {
    const mapped = LOCATION_MARKETS[locationLabel.toLowerCase()];
    const market = mapped ? parseMarket(mapped) : null;
    if (market) {
      locationCode = market.locationCode;
      languageCode = market.languageCode;
    }
  }
  const seeds = listField(cell(row, "seed_keywords", "seedKeywords", "seeds", "keywords"))?.map((seed) => neutralizeFormula(seed)) ?? null;
  const competitors = listField(cell(row, "competitors", "competitor_domains", "competitorDomains"));
  const locationIgnored = locationLabel && locationCode === null ? ` Location "${locationLabel}" is not a known market.` : "";
  const notes = [textOrNull(cell(row, "notes", "note")), locationIgnored.trim() || null].filter(Boolean).join(" ") || null;
  return {
    domain,
    name: neutralizeFormula(textOrNull(cell(row, "name", "project_name", "project"))),
    businessSummary: neutralizeFormula(textOrNull(cell(row, "business_summary", "businessSummary", "summary", "description"))),
    seedKeywords: seeds,
    competitors,
    locationCode,
    languageCode,
    notes: neutralizeFormula(notes),
  };
}

function competitorList(domain: string, raw: string[]): string[] {
  if (raw.length > MAX_COMPETITORS) throw new DomainError(`"${domain}" has more than ${MAX_COMPETITORS} competitors.`);
  const domains: string[] = [];
  for (const line of raw) {
    const host = normalizeDomain(line);
    if (host === domain) throw new DomainError(`"${domain}" lists itself as a competitor.`);
    if (isPlaceholderCompetitor(host)) throw new DomainError(`"${host}" is a placeholder. Add a real competitor domain.`);
    if (!domains.includes(host)) domains.push(host);
  }
  if (domains.length < 1) throw new DomainError(`"${domain}" needs at least one real competitor domain.`);
  return domains;
}

export async function importClientPack(stores: Stores, raw: string, options?: { write?: boolean }): Promise<ClientPackRowResult[]> {
  const write = options?.write !== false;
  const items = readClientPack(raw);
  const seen = new Set<string>();
  const projects = await stores.projects.list();
  const results: ClientPackRowResult[] = [];
  for (const item of items) {
    if ("error" in item) {
      results.push({ domain: item.domain, action: "error", message: `Row ${item.line}: ${item.error}`, notes: null });
      continue;
    }
    const row = item.fields;
    if (seen.has(row.domain)) {
      results.push({ domain: row.domain, action: "error", message: `Row ${item.line}: Domain is listed more than once in this pack.`, notes: row.notes });
      continue;
    }
    seen.add(row.domain);
    try {
      results.push(await applyRow(stores, projects, row, write, item.line));
    } catch (error) {
      const message = error instanceof DomainError ? error.message : "This row could not be imported.";
      results.push({ domain: row.domain, action: "error", message: `Row ${item.line}: ${message}`, notes: row.notes });
    }
  }
  return results;
}

async function applyRow(stores: Stores, projects: Project[], row: ClientPackFields, write: boolean, line: number): Promise<ClientPackRowResult> {
  const matches = projects.filter((project) => project.primaryDomain === row.domain);
  if (matches.length > 1) throw new DomainError(`More than one project uses ${row.domain}.`);
  const current = matches[0] ?? null;
  if (current?.systemKey) throw new DomainError(`${row.domain} is a system project and was left unchanged.`);

  const seeds = row.seedKeywords === null ? null : parseSeedKeywords(row.seedKeywords.join("\n"));
  const summary = row.businessSummary === null ? null : parseBusinessSummary(row.businessSummary);
  const marketNote = row.locationCode === null ? ` Market left as ${current ? "the saved market" : `${DEFAULT_MARKET.label}`}.` : "";

  if (!current) {
    if (!seeds) throw new DomainError(`"${row.domain}" needs 1–5 seed keywords. They are not taken from the domain.`);
    if (!summary) throw new DomainError(`"${row.domain}" needs a business summary.`);
    if (!row.competitors) throw new DomainError(`"${row.domain}" needs at least one real competitor domain.`);
    const competitors = competitorList(row.domain, row.competitors);
    if (!write) {
      return {
        domain: row.domain,
        action: "preview",
        message: `Row ${line}: Would create ${row.name ?? row.domain}.${marketNote}${row.notes ? " Notes are not stored." : ""}`,
        notes: row.notes,
      };
    }
    const created = await stores.projects.create({
      name: row.name ?? row.domain,
      primaryDomain: row.domain,
      competitorDomains: competitors,
      monthlyApiBudgetUsd: DEFAULT_MONTHLY_API_BUDGET_USD,
      seedKeywords: seeds,
      businessSummary: summary,
      locationCode: row.locationCode ?? DEFAULT_MARKET.locationCode,
      languageCode: row.languageCode ?? DEFAULT_MARKET.languageCode,
    });
    projects.push(created);
    const named = row.name ? "" : " Name set to the domain. It was not used as a keyword.";
    const notesLine = row.notes ? " Notes are not stored." : "";
    return {
      domain: row.domain,
      action: "created",
      message: `Created ${created.name}.${named}${marketNote}${notesLine}`,
      notes: row.notes,
    };
  }

  const competitors = row.competitors === null ? null : competitorList(row.domain, row.competitors);
  const nextSeeds = seeds ?? current.seedKeywords;
  const nextSummary = summary ?? current.businessSummary;
  const nextCompetitors = competitors ?? current.competitorDomains;
  if (nextSeeds.length < 1) throw new DomainError(`"${row.domain}" needs 1–5 seed keywords. They are not taken from the domain.`);
  if (!nextSummary || nextSummary.trim().length < 20) throw new DomainError(`"${row.domain}" needs a business summary.`);
  if (realCompetitorDomains(nextCompetitors).length < 1) {
    throw new DomainError(`"${row.domain}" needs at least one real competitor domain.`);
  }
  if (!write) {
    return {
      domain: row.domain,
      action: "preview",
      message: `Row ${line}: Would update ${current.name}.${marketNote}${row.notes ? " Notes are not stored." : ""}`,
      notes: row.notes,
    };
  }
  const updated = await stores.projects.update(current.id, {
    name: row.name ?? current.name,
    primaryDomain: current.primaryDomain,
    competitorDomains: nextCompetitors,
    monthlyApiBudgetUsd: current.monthlyApiBudgetUsd,
    crawlPageCap: current.crawlPageCap,
    cmsProvider: current.cmsProvider,
    gscProperty: current.gscProperty,
    seedKeywords: nextSeeds,
    businessSummary: nextSummary,
    locationCode: row.locationCode ?? current.locationCode,
    languageCode: row.languageCode ?? current.languageCode,
  });
  if (!updated) throw new DomainError(`"${row.domain}" could not be updated.`);
  const index = projects.findIndex((project) => project.id === current.id);
  if (index >= 0) projects[index] = updated;
  return {
    domain: row.domain,
    action: "updated",
    message: `Updated ${updated.name}.${marketNote}${row.notes ? " Notes are not stored." : ""}`,
    notes: row.notes,
  };
}
