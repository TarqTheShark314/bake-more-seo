const PDF_LINE_WIDTH = 90;

/** Uncompressed Helvetica PDF. The text stays readable in the file bytes. */
export function renderTextPdf(lines: string[]): Uint8Array {
  const wrapped: string[] = [];
  const source = lines.length > 0 ? lines : [""];
  for (const line of source) wrapped.push(...wrapPdfLine(line.replace(/[^\x20-\x7e]/g, "?")));
  const pageLines = 46;
  const pages: string[][] = [];
  for (let index = 0; index < wrapped.length; index += pageLines) pages.push(wrapped.slice(index, index + pageLines));

  const objects: string[] = [];
  const pageIds: number[] = [];
  let nextId = 4;
  for (const linesOnPage of pages) {
    const pageId = nextId;
    const contentId = nextId + 1;
    nextId += 2;
    pageIds.push(pageId);
    const commands = ["BT", "/F1 11 Tf", "54 740 Td", "14 TL"];
    linesOnPage.forEach((line, index) => {
      const shown = `(${escapePdfText(line)}) Tj`;
      commands.push(index === 0 ? shown : `T* ${shown}`);
    });
    commands.push("ET");
    const stream = commands.join("\n");
    objects.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`);
    objects.push(`${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
  }

  const kids = pageIds.map((id) => `${id} 0 R`).join(" ");
  const body = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    `2 0 obj\n<< /Type /Pages /Count ${pageIds.length} /Kids [${kids}] >>\nendobj\n`,
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ...objects,
  ];
  let offset = "%PDF-1.4\n".length;
  const xref = ["xref", `0 ${body.length + 1}`, "0000000000 65535 f "];
  const chunks = ["%PDF-1.4\n"];
  for (const object of body) {
    xref.push(`${String(offset).padStart(10, "0")} 00000 n `);
    chunks.push(object);
    offset += object.length;
  }
  chunks.push(`${xref.join("\n")}\ntrailer\n<< /Size ${body.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
  return new TextEncoder().encode(chunks.join(""));
}

function wrapPdfLine(clean: string): string[] {
  if (clean.length <= PDF_LINE_WIDTH) return [clean];
  const lines: string[] = [];
  let rest = clean;
  while (rest.length > PDF_LINE_WIDTH) {
    const space = rest.lastIndexOf(" ", PDF_LINE_WIDTH);
    if (space > 0) {
      lines.push(rest.slice(0, space));
      rest = rest.slice(space + 1);
    } else {
      lines.push(rest.slice(0, PDF_LINE_WIDTH));
      rest = rest.slice(PDF_LINE_WIDTH);
    }
  }
  lines.push(rest);
  return lines;
}

function escapePdfText(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}
