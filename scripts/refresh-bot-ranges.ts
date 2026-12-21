/**
 * Refresh bundled crawler IP ranges from the publishers' JSON files.
 * Google-Extended is a robots.txt token and has no range file.
 *
 *   npx tsx scripts/refresh-bot-ranges.ts
 *
 * This does not run on a schedule. The bot-log page shows the creationTime
 * baked into each file. Re-run this when that date is stale, then commit the JSON.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.join(process.cwd(), "src/lib/logs/ranges");

const FILES: Array<{ file: string; url: string }> = [
  { file: "googlebot.json", url: "https://developers.google.com/static/crawling/ipranges/common-crawlers.json" },
  { file: "gptbot.json", url: "https://openai.com/gptbot.json" },
  { file: "searchbot.json", url: "https://openai.com/searchbot.json" },
  { file: "chatgpt-user.json", url: "https://openai.com/chatgpt-user.json" },
  { file: "perplexitybot.json", url: "https://www.perplexity.ai/perplexitybot.json" },
  { file: "bingbot.json", url: "https://www.bing.com/toolbox/bingbot.json" },
];

async function main(): Promise<void> {
  for (const source of FILES) {
    const response = await fetch(source.url, { redirect: "follow" });
    if (!response.ok) throw new Error(`${source.url} returned HTTP ${response.status}`);
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("creationTime" in body) || !("prefixes" in body)) {
      throw new Error(`${source.url} did not return creationTime and prefixes.`);
    }
    await writeFile(path.join(ROOT, source.file), `${JSON.stringify(body, null, 2)}\n`);
    const created = (body as { creationTime?: unknown }).creationTime;
    console.log(`${source.file} ${typeof created === "string" ? created : ""}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not refresh bot ranges.");
  process.exitCode = 1;
});
