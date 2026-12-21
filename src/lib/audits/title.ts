const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
};

/**
 * Title text the way a browser shows it: one entity decode pass is not enough
 * when the CMS double-encodes, and zero-width characters should not count.
 */
export function visibleTitle(raw: string): string {
  let value = raw.replace(/[\u200b\u200c\u200d\ufeff\u00ad]/g, "");
  for (let pass = 0; pass < 2; pass += 1) {
    const decoded = decodeEntities(value);
    if (decoded === value) break;
    value = decoded;
  }
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** Code points, so a single emoji is one character. */
export function titleLength(title: string): number {
  return Array.from(visibleTitle(title)).length;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return entity;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}
