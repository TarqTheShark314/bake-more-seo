/**
 * Set an agency password from the operator's machine.
 *
 *   read -rs NEW_PASSWORD
 *   export NEW_PASSWORD
 *   DATABASE_URL='postgres://...' npx tsx scripts/set-password.ts ada@bakemorepies.com
 *
 * Or pipe the password on stdin. Do not put the password on the command line.
 */
import { config as loadEnv } from "dotenv";
import { pathToFileURL } from "node:url";
import { bootstrapPassword, readBootstrapPassword } from "@/lib/auth/bootstrap";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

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
  const useEnv = typeof process.env.NEW_PASSWORD === "string" && process.env.NEW_PASSWORD.length > 0;
  const fromStdin = useEnv || process.stdin.isTTY ? null : await readStdin();
  const password = readBootstrapPassword({
    envPassword: process.env.NEW_PASSWORD,
    stdin: fromStdin,
    stdinIsTTY: Boolean(process.stdin.isTTY),
  });
  if (!password.ok) {
    console.error(`Failed: ${password.error}`);
    process.exitCode = 1;
    return;
  }
  const result = await bootstrapPassword({ email, password: password.password, now: Date.now() });
  if (!result.ok) {
    console.error(`Failed: ${result.error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Password set for ${result.email}.`);
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  main().catch(() => {
    console.error("Failed: Password was not set.");
    process.exitCode = 1;
  });
}
