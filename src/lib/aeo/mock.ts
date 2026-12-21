import { hash32, keywordSlug } from "@/lib/ranks/mock-serp";
import type { AeoMockRow, MockAeoInput } from "@/lib/aeo/types";

export function mockAeoRow(input: MockAeoInput): AeoMockRow {
  const hash = hash32(`${input.domain}|${input.prompt}|${input.engine}|${input.monthStamp}`);
  const mentioned = hash % 3 !== 0;
  const citedOwn = mentioned && hash % 2 === 0;
  const citedOther = !citedOwn && hash % 5 === 0;
  const rankInAnswer = mentioned ? (hash % 5) + 1 : null;
  // Arithmetic `>>` is the pinned shift. `>>>` changes these rows.
  let competitorsNamed = input.competitors.filter((_, index) => ((hash >> (index + 1)) & 1) === 1);
  const slug = keywordSlug(input.prompt);
  let citedUrl: string | null = null;
  if (citedOwn) citedUrl = `https://${input.domain}/${slug}`;
  else if (citedOther && input.competitors.length > 0) {
    const host = input.competitors[hash % input.competitors.length]!;
    citedUrl = `https://${host}/${slug}`;
    if (!competitorsNamed.includes(host)) {
      competitorsNamed = input.competitors.filter((domain) => competitorsNamed.includes(domain) || domain === host);
    }
  }
  const excerpt = mentioned ? `${input.domain} is named in the answer for ${input.prompt}.`.slice(0, 240) : null;
  return { origin: "mock", mentioned, citedUrl, rankInAnswer, competitorsNamed, excerpt };
}

export function buildMockLlmResponse(input: MockAeoInput): unknown {
  const row = mockAeoRow(input);
  const slug = keywordSlug(input.prompt);
  const annotations: Array<{ url: string }> = [];
  if (row.citedUrl) annotations.push({ url: row.citedUrl });
  for (const host of row.competitorsNamed) {
    const url = `https://${host}/${slug}`;
    if (!annotations.some((annotation) => annotation.url === url)) annotations.push({ url });
  }
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost: 0,
    tasks: [
      {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0,
        result: [
          {
            items: [
              {
                type: "message",
                mock_mentioned: row.mentioned,
                mock_rank: row.rankInAnswer,
                mock_cited_url: row.citedUrl,
                mock_competitors: row.competitorsNamed,
                mock_excerpt: row.excerpt,
                sections: [{ text: row.excerpt ?? "", annotations }],
              },
            ],
          },
        ],
      },
    ],
  };
}
