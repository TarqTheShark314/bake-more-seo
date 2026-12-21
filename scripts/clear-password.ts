/**
 * Clear an agency password so the address can be claimed again on the sign-in page.
 *
 *   DATABASE_URL='postgres://...' npm run auth:clear-password -- ada@bakemorepies.com
 */
import { config as loadEnv } from "dotenv";
import { pathToFileURL } from "node:url";
import { clearPassword } from "@/lib/auth/bootstrap";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

async function main(): Promise<void> {
  const email = process.argv[2] ?? "";
  if (!email || process.argv.length > 3) {
    console.error("Failed: pass the email as the only argument.");
    process.exitCode = 1;
    return;
  }
  if (!process.env.DATABASE_URL) {
    console.error("Failed: DATABASE_URL is not set.");
    process.exitCode = 1;
    return;
  }
  const result = await clearPassword({ email, now: Date.now() });
  if (!result.ok) {
    console.error(`Failed: ${result.error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Password cleared for ${result.email}.`);
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  main().catch(() => {
    console.error("Failed: Password was not cleared.");
    process.exitCode = 1;
  });
}
