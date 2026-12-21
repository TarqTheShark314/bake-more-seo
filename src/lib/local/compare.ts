export type CitationStatus = "consistent" | "mismatch" | "missing";

export type CitationInput = {
  source: string;
  name: string | null;
  address: string | null;
  phone: string | null;
};

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function same(left: string | null, right: string): boolean | null {
  if (left === null || left.trim() === "") return null;
  return compact(left) === compact(right);
}

export function citationStatus(expected: { name: string; address: string; phone: string }, listing: CitationInput): CitationStatus {
  const checks = [same(listing.name, expected.name), same(listing.address, expected.address), same(listing.phone, expected.phone)];
  if (checks.some((item) => item === null)) return "missing";
  return checks.every((item) => item === true) ? "consistent" : "mismatch";
}
