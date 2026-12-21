const UUID = /^\/projects\/([0-9a-f-]{36})(?:\/|$)/i;

export function parseProjectIdFromPath(path: string): string | null {
  const m = path.match(UUID);
  return m?.[1] ?? null;
}

const PAGE_SUFFIX: Record<string, string> = {
  overview: "",
  audit: "/audit",
  keywords: "/keywords",
  competitors: "/competitors",
  domain: "/domain",
  aeo: "/aeo",
  "quick-wins": "/quick-wins",
  traffic: "/traffic",
  backlinks: "/backlinks",
  content: "/content",
  local: "/local",
  ranks: "/ranks",
  logs: "/logs",
  "bot-logs": "/logs",
  report: "/report",
  mentions: "/mentions",
  spend: "/spend",
};

const GLOBAL_PATHS = new Set(["/", "/prospects", "/reports", "/spend", "/alerts"]);

const APP_HOSTS = new Set([
  "seo-platform-rosy.vercel.app",
  "seo-platform-bmp16.vercel.app",
  "seo-platform-git-main-bmp16.vercel.app",
]);

function isAppHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (APP_HOSTS.has(host)) return true;
  return host.endsWith("-bmp16.vercel.app");
}

/** Turn a bot reply into markdown links and fill the real project id. */
export function prepareHelperReply(text: string, projectId: string | null): string {
  const id = projectId && /^[0-9a-f-]{36}$/i.test(projectId) ? projectId : null;
  let next = text;
  if (id) {
    next = next.replaceAll("{projectId}", id).replaceAll("{project_id}", id);
  } else {
    next = next.replace(/\[([^\]]+)\]\([^)]*\{project(?:Id|_id)\}[^)]*\)/g, "$1");
    next = next.replace(/(^|[\s(])\/projects\/\{project(?:Id|_id)\}(?:\/[A-Za-z0-9_-]+)*(?=$|[\s).,])/g, "$1");
  }
  const held: string[] = [];
  next = next.replace(/\[([^\]]+)\]\(([^)]*)\)/g, (match, label: string, href: string) => {
    const link = href === "/projects" || href === "/projects/" ? `[${label}](/)` : match;
    held.push(link);
    return `\u0000${held.length - 1}\u0000`;
  });
  next = next.replace(/(^|\s)(\/projects(?:\/[A-Za-z0-9_-]+)*)(?=$|[\s).,])/g, (_match, lead: string, path: string) => {
    if (path === "/projects") return `${lead}[Projects](/)`;
    if (path.includes("//")) return lead;
    return `${lead}[${path}](${path})`;
  });
  return next.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => held[Number(index)] ?? "");
}

export function helperDeepLink(
  projectId: string | null,
  page: keyof typeof PAGE_SUFFIX,
): string {
  if (!projectId) return page === "spend" ? "/spend" : "/";
  return `/projects/${projectId}${PAGE_SUFFIX[page] ?? ""}`;
}

/** Turn a helper markdown link into an in-app path. Other http(s) URLs stay external. */
export function helperInAppHref(raw: string, projectId: string | null): { href: string; external: boolean } | null {
  let href = raw.trim();
  if (href.startsWith("<") && href.endsWith(">")) href = href.slice(1, -1).trim();
  if (!href || /[\u0000-\u0020\\]/.test(href)) return null;

  if (!href.startsWith("/")) {
    try {
      const url = new URL(href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      if (!isAppHost(url.hostname)) return { href: url.href, external: true };
      const inApp = workspacePath(url.pathname, projectId);
      if (!inApp) return { href: url.href, external: true };
      return { href: `${inApp}${url.search}${url.hash}`, external: false };
    } catch {
      const suffix = PAGE_SUFFIX[href];
      if (suffix === undefined || !projectId) return null;
      return { href: `/projects/${projectId}${suffix}`, external: false };
    }
  }

  let path = href;
  let extra = "";
  const hashAt = path.indexOf("#");
  if (hashAt >= 0) {
    extra = path.slice(hashAt) + extra;
    path = path.slice(0, hashAt);
  }
  const queryAt = path.indexOf("?");
  if (queryAt >= 0) {
    extra = path.slice(queryAt) + extra;
    path = path.slice(0, queryAt);
  }
  if (path.startsWith("//")) return null;
  const inApp = workspacePath(path, projectId);
  if (!inApp) return { href, external: false };
  return { href: `${inApp}${extra}`, external: false };
}

function workspacePath(path: string, projectId: string | null): string | null {
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (GLOBAL_PATHS.has(path)) return path;
  if (/^\/projects\/[0-9a-f-]{36}(\/|$)/i.test(path)) return path;
  const bare = path.replace(/^\/+/, "");
  const suffix = PAGE_SUFFIX[bare];
  if (suffix === undefined || !projectId) return null;
  return `/projects/${projectId}${suffix}`;
}
