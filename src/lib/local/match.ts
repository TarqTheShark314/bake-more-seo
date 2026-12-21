/** Results saved before location ids were stored are matched by business name and keyword. */
export function paramsMatchLocation(params: unknown, location: { id: string; businessName: string; keyword: string }): boolean {
  if (!params || typeof params !== "object") return false;
  const id = locationIdOf(params);
  if (id) return id === location.id;
  const row = params as { business_name?: unknown; keyword?: unknown };
  return row.business_name === location.businessName && row.keyword === location.keyword;
}

export function locationIdOf(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const id = (params as { locationId?: unknown }).locationId;
  return typeof id === "string" ? id : null;
}
