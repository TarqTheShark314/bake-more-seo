import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full));
    else if (entry === "route.ts") found.push(full);
  }
  return found;
}

function isExemptRoute(file: string): boolean {
  const normalized = file.split(path.sep).join("/");
  if (normalized.includes("/api/schedule/")) return true;
  if (normalized.includes("/api/share/")) return true;
  return [
    "src/app/api/content/brief-reply/route.ts",
    "src/app/api/helper/reply/route.ts",
    "src/app/api/mcp/route.ts",
    "src/app/api/render/route.ts",
    "src/app/auth/sign-out/route.ts",
  ].includes(normalized);
}

function functionBodyBrace(source: string, exportAt: number): number {
  const paren = source.indexOf("(", exportAt);
  let depth = 0;
  let cursor = paren;
  for (; cursor < source.length; cursor += 1) {
    if (source[cursor] === "(") depth += 1;
    else if (source[cursor] === ")") {
      depth -= 1;
      if (depth === 0) {
        cursor += 1;
        break;
      }
    }
  }
  let angle = 0;
  let brace = 0;
  for (; cursor < source.length; cursor += 1) {
    const char = source[cursor];
    if (char === "<") angle += 1;
    else if (char === ">" && angle > 0) angle -= 1;
    else if (char === "{") {
      if (angle === 0 && brace === 0) return cursor;
      brace += 1;
    } else if (char === "}" && brace > 0) brace -= 1;
  }
  return -1;
}

describe("auth coverage", () => {
  it("requires a session in every server action except password sign-in and create account", () => {
    const dir = "src/app/actions";
    for (const file of readdirSync(dir)) {
      const source = readFileSync(path.join(dir, file), "utf8");
      if (file === "auth.ts") {
        expect(source).not.toContain("requireUser(");
        expect(source).toContain("signInWithPasswordAction");
        expect(source).toContain("createAccountAction");
        expect(source).toContain("sameOriginPost");
        expect(source).not.toContain("consumeMagicLink");
        expect(source).not.toContain("finishSignInAction");
        continue;
      }
      let searchFrom = 0;
      let found = 0;
      while (searchFrom < source.length) {
        const exportAt = source.indexOf("export async function ", searchFrom);
        if (exportAt === -1) break;
        found += 1;
        const brace = functionBodyBrace(source, exportAt);
        const firstLine = source
          .slice(brace + 1)
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.length > 0);
        expect(firstLine, file).toBe("await requireUser();");
        searchFrom = brace + 1;
      }
      expect(found, file).toBeGreaterThan(0);
    }
  });

  it("requires a session in internal API routes and leaves machine routes on their own auth", () => {
    const routes = [...walk("src/app/api"), ...walk("src/app/auth")];
    expect(routes.some((file) => file.endsWith(`${path.sep}health${path.sep}route.ts`))).toBe(false);
    for (const file of routes) {
      const source = readFileSync(file, "utf8");
      if (isExemptRoute(file)) {
        expect(source, file).not.toContain("requireApiUser");
        continue;
      }
      expect(source, file).toContain("requireApiUser");
      const guardAt = source.indexOf("requireApiUser");
      const runtimeAt = source.indexOf("getRuntime(");
      if (runtimeAt !== -1) expect(guardAt, file).toBeLessThan(runtimeAt);
    }
  });

  it("requires a validated session in every workspace page and layout and in the data loaders", () => {
    const pages = walkFiles("src/app/(workspace)").filter((file) => file.endsWith("page.tsx") || file.endsWith("layout.tsx"));
    expect(pages.length).toBeGreaterThan(10);
    for (const file of pages) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toContain("getRuntime(");
      expect(source, file).toMatch(/requireUser\(|getWorkspaceRuntime\(/);
      const bodies = exportedAsyncBodies(source);
      expect(bodies.length, file).toBeGreaterThan(0);
      for (const action of bodies) {
        const dataAt = firstIndex(action.body, [".stores", "rollupAccount(", "loadPortfolio(", "loadProject(", "loadMonthRollup(", "getRuntime("]);
        if (dataAt === -1) {
          expect(action.body, file).toContain("requireUser(");
          continue;
        }
        const guardAt = firstIndex(action.body, ["requireUser(", "getWorkspaceRuntime("]);
        expect(guardAt, `${file} ${action.name}`).toBeGreaterThanOrEqual(0);
        expect(guardAt, `${file} ${action.name}`).toBeLessThan(dataAt);
      }
    }

    const loaders = readFileSync("src/server/loaders.ts", "utf8");
    for (const name of ["getWorkspaceRuntime", "loadProject", "loadMonthRollup"]) {
      const start = loaders.indexOf(name);
      const slice = loaders.slice(start, start + 500);
      expect(slice.indexOf("await requireUser("), name).toBeGreaterThanOrEqual(0);
      expect(slice.indexOf("await requireUser("), name).toBeLessThan(slice.indexOf("getRuntime("));
    }
    const projectLayout = readFileSync("src/app/(workspace)/projects/[projectId]/layout.tsx", "utf8");
    expect(projectLayout.indexOf("await requireUser(")).toBeLessThan(projectLayout.indexOf("loadProject("));
    expect(projectLayout.indexOf("await requireUser(")).toBeLessThan(projectLayout.indexOf("loadMonthRollup("));
  });

  it("covers export const actions and inline use server functions", () => {
    const files = walkFiles("src").filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"));
    // createAccountAction is intentionally public: same-origin check, IP and mailbox
    // limits, claim cap, domain allowlist, and argon2id. It does not read a session.
    const allow = new Set(["signInWithPasswordAction", "createAccountAction"]);
    let seen = 0;
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (!source.includes("use server")) continue;
      const fileIsServer = /^\s*["']use server["']/.test(source);
      if (fileIsServer) {
        for (const action of exportedAsyncBodies(source, true)) {
          seen += 1;
          const name = action.name;
          if (allow.has(name)) {
            expect(action.body, `${file} ${name}`).not.toContain("requireUser(");
            expect(action.body, `${file} ${name}`).not.toContain("getRuntime(");
            continue;
          }
          const firstLine = action.body.split("\n").map((line) => line.trim()).find((line) => line.length > 0);
          expect(firstLine, `${file} ${name}`).toBe("await requireUser();");
        }
      }
      for (const inline of inlineServerBodies(source)) {
        seen += 1;
        if (allow.has(inline.name)) {
          expect(inline.body, `${file} ${inline.name}`).not.toContain("requireUser(");
          continue;
        }
        expect(inline.body, `${file} ${inline.name}`).toContain("requireUser(");
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

function walkFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walkFiles(full));
    else found.push(full);
  }
  return found;
}

function firstIndex(source: string, needles: string[]): number {
  const indexes = needles.map((needle) => source.indexOf(needle)).filter((index) => index >= 0);
  return indexes.length === 0 ? -1 : Math.min(...indexes);
}

function exportedAsyncBodies(source: string, named = false): Array<{ name: string; body: string }> {
  const found: Array<{ name: string; body: string }> = [];
  const pattern = /export default async function ([A-Za-z0-9_]+)|export async function ([A-Za-z0-9_]+)|export const ([A-Za-z0-9_]+) = async\b/g;
  for (const match of source.matchAll(pattern)) {
    const name = match[1] ?? match[2] ?? match[3] ?? "";
    const brace = functionBodyBrace(source, match.index ?? 0);
    if (brace < 0) continue;
    const body = source.slice(brace + 1, nextFunctionEnd(source, brace));
    found.push(named ? { name, body } : { name, body });
  }
  return found;
}

function inlineServerBodies(source: string): Array<{ name: string; body: string }> {
  const found: Array<{ name: string; body: string }> = [];
  const pattern = /["']use server["']/g;
  for (const match of source.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at < 80 && /^\s*["']use server["']/.test(source)) continue;
    const before = source.slice(Math.max(0, at - 240), at);
    const name = /(?:function|const|let)\s+([A-Za-z0-9_]+)/.exec(before)?.[1] ?? "inline";
    const brace = source.indexOf("{", at);
    if (brace < 0) continue;
    found.push({ name, body: source.slice(brace + 1, nextFunctionEnd(source, brace)) });
  }
  return found;
}

function nextFunctionEnd(source: string, brace: number): number {
  let depth = 0;
  for (let cursor = brace; cursor < source.length; cursor += 1) {
    if (source[cursor] === "{") depth += 1;
    else if (source[cursor] === "}") {
      depth -= 1;
      if (depth === 0) return cursor;
    }
  }
  return source.length;
}