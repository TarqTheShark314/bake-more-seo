<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Niche and market

Do not invent a client's niche from the domain hostname or its stem. Brand names are not product keywords (Bake More Pies is an agency, not a bakery).

Client create and edit require 1–5 seed keywords, a short business summary, and a market (`locationCode` + `languageCode`). Monthly keyword ideas and overview use those seeds and that market. If seed keywords are empty, skip ideas and overview and say so. Do not fall back to the domain stem.

The Prospects system project stays without seeds. Score keyword and prompt text with `src/lib/projects/niche.ts`. A row is off-niche when it shares no token with the seeds or the summary after stopwords are removed. Words in the summary count as on-niche, so do not describe products the company does not sell.
