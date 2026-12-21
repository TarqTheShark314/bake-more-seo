export const MARKETS = [
  { locationCode: 2840, languageCode: "en", label: "United States · English" },
  { locationCode: 2826, languageCode: "en", label: "United Kingdom · English" },
  { locationCode: 2124, languageCode: "en", label: "Canada · English" },
  { locationCode: 2036, languageCode: "en", label: "Australia · English" },
  { locationCode: 2356, languageCode: "en", label: "India · English" },
  { locationCode: 2276, languageCode: "de", label: "Germany · German" },
  { locationCode: 2250, languageCode: "fr", label: "France · French" },
  { locationCode: 2724, languageCode: "es", label: "Spain · Spanish" },
  { locationCode: 2528, languageCode: "nl", label: "Netherlands · Dutch" },
  { locationCode: 2076, languageCode: "pt", label: "Brazil · Portuguese" },
] as const;

export type Market = (typeof MARKETS)[number];

export function marketKey(market: { locationCode: number; languageCode: string }): string {
  return `${market.locationCode}:${market.languageCode}`;
}

export function parseMarket(value: string): Market | null {
  return MARKETS.find((market) => marketKey(market) === value) ?? null;
}

export function marketLabel(locationCode: number, languageCode: string): string {
  return (
    MARKETS.find((market) => market.locationCode === locationCode && market.languageCode === languageCode)?.label ??
    `${languageCode} · location ${locationCode}`
  );
}

export const DEFAULT_MARKET = MARKETS[0];
