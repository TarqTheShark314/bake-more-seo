import {
  BACKTEST_PROJECT_COUNT,
  RIVERBEND_MONTHLY_BUDGET_USD,
  STANDARD_MONTHLY_BUDGET_USD,
  TIGHT_MONTHLY_BUDGET_USD,
} from "@/lib/schedule/profile";

export const ROSTER_LOCATION_CODE = 2840;
export const ROSTER_LANGUAGE_CODE = "en";
/** Explicit fixture seed so the cost band includes ideas and overview. Not a domain stem. */
export const ROSTER_SEED_KEYWORDS = ["local service"];
/** Fixture summary so the cost band still includes ideas. Not derived from a domain. */
export const ROSTER_BUSINESS_SUMMARY = "Local service business used only for the monthly cost fixture.";

export type RosterEntry = {
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number;
  tight: boolean;
  locationCode: number;
  languageCode: string;
  seedKeywords: string[];
  businessSummary: string;
};

function rosterMarket(partial: Omit<RosterEntry, "locationCode" | "languageCode" | "seedKeywords" | "businessSummary">): RosterEntry {
  return {
    ...partial,
    locationCode: ROSTER_LOCATION_CODE,
    languageCode: ROSTER_LANGUAGE_CODE,
    seedKeywords: [...ROSTER_SEED_KEYWORDS],
    businessSummary: ROSTER_BUSINESS_SUMMARY,
  };
}

/** Eighty demo projects. Riverbend is the real-shaped fixture; the rest stay on *.example. */
export function backtestRoster(): RosterEntry[] {
  const rows: RosterEntry[] = [
    rosterMarket({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: RIVERBEND_MONTHLY_BUDGET_USD,
      tight: false,
    }),
  ];
  for (let n = 1; n <= BACKTEST_PROJECT_COUNT - 1; n += 1) {
    const label = String(n).padStart(2, "0");
    const tight = n >= 78;
    rows.push(
      rosterMarket({
        name: `Client ${label}`,
        primaryDomain: `client-${label}.example`,
        competitorDomains: [`client-${label}-rival.example`],
        monthlyApiBudgetUsd: tight ? TIGHT_MONTHLY_BUDGET_USD : STANDARD_MONTHLY_BUDGET_USD,
        tight,
      }),
    );
  }
  return rows;
}
