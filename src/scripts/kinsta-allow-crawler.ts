import { config } from "dotenv";
import { allowCrawlerEverywhere, CRAWLER_RULE } from "@/lib/kinsta/allow-crawler";

config({ path: ".env.local" });
config({ path: ".env" });

async function main() {
  const token = process.env.KINSTA_API_KEY ?? "";
  const companyId = process.env.KINSTA_COMPANY_ID ?? "";
  if (!token || !companyId) throw new Error("Set KINSTA_API_KEY and KINSTA_COMPANY_ID (MyKinsta > Company settings > API keys).");
  const apply = process.argv.includes("--apply");
  console.log(`${apply ? "Applying" : "Dry run (add --apply to change anything)"}: ${CRAWLER_RULE.action} ${CRAWLER_RULE.type} "${CRAWLER_RULE.value}"`);
  const outcomes = await allowCrawlerEverywhere({ fetchImpl: fetch, token, companyId, apply });
  for (const row of outcomes) console.log(`${row.status.padEnd(9)} ${row.siteName} / ${row.envName}${row.detail ? ` - ${row.detail}` : ""}`);
  const count = (status: string) => outcomes.filter((row) => row.status === status).length;
  console.log(`${outcomes.length} environments: ${count("added")} added, ${count("present")} already set, ${count("would-add")} would add, ${count("failed")} failed.`);
  if (count("failed") > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
