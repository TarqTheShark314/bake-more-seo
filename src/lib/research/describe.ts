import { marketLabel } from "@/lib/markets";
import { positionWindowLabel } from "@/lib/research/position";

export function describeParams(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const record = params as Record<string, unknown>;
  const bits: string[] = [];
  if (typeof record.target === "string") bits.push(record.target);
  if (typeof record.target1 === "string" && typeof record.target2 === "string") {
    const gap = record.intersections === false;
    bits.push(gap ? `${record.target1} ranks, ${record.target2} does not` : `${record.target1} ∩ ${record.target2}`);
  }
  if (Array.isArray(record.keywords)) bits.push(record.keywords.filter((item) => typeof item === "string").join(", "));
  if (Array.isArray(record.targets)) bits.push(record.targets.filter((item) => typeof item === "string").join(", "));
  if (typeof record.location_code === "number" && typeof record.language_code === "string") {
    bits.push(marketLabel(record.location_code, record.language_code));
  }
  if (typeof record.limit === "number") bits.push(`limit ${record.limit}`);
  if (record.closely_variants === true) bits.push("phrase match");
  if (Array.isArray(record.order_by) && record.order_by.includes("relevance,desc")) bits.push("relevance");
  const positions = positionWindowLabel(record);
  if (positions) bits.push(positions);
  return bits.length > 0 ? bits.join(" · ") : null;
}
