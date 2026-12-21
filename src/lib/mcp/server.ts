import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { authorizeMcp } from "@/lib/mcp/auth";
import {
  listProjects,
  refreshBacklinks,
  refreshCompetitorResearch,
  refreshDomainResearch,
  refreshKeywordResearch,
  refreshTraffic,
  getSiteAuditStatus,
  runAeoCheck,
  runProjectAudit,
  type McpContext,
} from "@/lib/mcp/actions";

const INSTRUCTIONS = [
  "Call list_projects and pass a returned projectId.",
  "Research tools use the project's saved market unless market is locationCode:languageCode.",
  "They are cache-first unless refresh is true, and they follow DATAFORSEO_MODE and the monthly budget.",
  "Empty seed keywords skip ideas and overview. Do not invent keywords from the domain name.",
  "run_site_audit starts the crawl and returns immediately. It does not wait for pages. If an audit is already running, it returns that run.",
  "get_site_audit_status reads one audit run and does not crawl. run_site_audit follows AUDIT_MODE and does not call DataForSEO.",
  "run_aeo_check covers ChatGPT, Perplexity, Gemini, Google AI Overviews, Claude, and Grok, and skips a check newer than 30 days.",
].join(" ");

const projectId = z.string().describe("Project id from list_projects.");
const market = z.string().optional().describe("Market as locationCode:languageCode, for example 2840:en. Defaults to the market saved on the project.");
const refresh = z.boolean().optional().describe("Set true to bypass a warm cache. The project budget and DATAFORSEO_MODE still apply.");

function toolText(payload: { ok: boolean; status?: string; costUsd?: number; error?: string | null; summary?: string }) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload as Record<string, unknown>,
    isError: payload.ok === false,
  };
}

async function callTool(work: () => Promise<{ ok: boolean }>) {
  try {
    return toolText(await work());
  } catch {
    const summary = "The action failed.";
    return toolText({ ok: false, status: "error", costUsd: 0, error: summary, summary });
  }
}

export function createSeoMcpServer(ctx: McpContext): McpServer {
  const server = new McpServer({ name: "seo-platform", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description: "List projects so you can choose a projectId. Includes the Prospects system project. Does not call DataForSEO.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => callTool(() => listProjects(ctx)),
  );

  server.registerTool(
    "run_site_audit",
    {
      title: "Run site audit",
      description: "Start or continue the site audit for one project, the same crawl as the Audit tab. Returns immediately with status started and an auditRunId. The crawl keeps running in the background inside the 300s budget and save buffer. If an audit is already running, returns that run with status running and does not start another. Follows AUDIT_MODE. Does not call DataForSEO and does not write API spend. pageCap, when set, updates the saved cap on a client project.",
      inputSchema: {
        projectId,
        pageCap: z.union([z.number().int(), z.string()]).optional().describe("Crawl page cap from 1 to 1500. Omit to keep the cap saved on the project."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => runProjectAudit(ctx, args)),
  );

  server.registerTool(
    "get_site_audit_status",
    {
      title: "Get site audit status",
      description: "Read one site audit run for a project. Pass auditRunId from run_site_audit, or omit it to read the latest run. Returns status, startedAt, finishedAt, pagesCrawled, issueCount, coverage, passIndex, note, and needsAnotherPass. Does not crawl and does not call DataForSEO.",
      inputSchema: {
        projectId,
        auditRunId: z.string().optional().describe("Audit run id from run_site_audit. Omit to read the latest run for the project."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => callTool(() => getSiteAuditStatus(ctx, args)),
  );

  server.registerTool(
    "refresh_domain_research",
    {
      title: "Refresh domain research",
      description: "Refresh the Domain tab for a project: rank overview, history, top pages, and a ranked-keyword sample. target defaults to the primary domain. Cache-first unless refresh is true.",
      inputSchema: {
        projectId,
        target: z.string().optional().describe("Domain to look up. Defaults to the project's primary domain."),
        market,
        refresh,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => refreshDomainResearch(ctx, args)),
  );

  server.registerTool(
    "refresh_competitor_research",
    {
      title: "Refresh competitor research",
      description: "Refresh the Competitors tab: keyword overlap and keyword gap for one to three saved competitors. Omit competitors to use the first three saved on the project. Cache-first unless refresh is true.",
      inputSchema: {
        projectId,
        competitors: z.array(z.string()).max(3).optional().describe("Saved competitor domains. One to three. Omit to use the first three saved on the project."),
        market,
        refresh,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => refreshCompetitorResearch(ctx, args)),
  );

  server.registerTool(
    "refresh_keyword_research",
    {
      title: "Refresh keyword research",
      description: "Refresh the Keywords tab: ranked keywords for the primary domain, plus ideas and overview from the saved seed keywords. Skips ideas and overview when seeds are empty. Does not use the domain name as a keyword. Cache-first unless refresh is true.",
      inputSchema: { projectId, market, refresh },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => refreshKeywordResearch(ctx, args)),
  );

  server.registerTool(
    "run_aeo_check",
    {
      title: "Run AEO check",
      description: "Run the monthly AEO check for one project across ChatGPT, Perplexity, Gemini, Google AI Overviews, Claude, and Grok. Skips when there is no active prompt or a completed check is newer than 30 days. Follows DATAFORSEO_MODE and the monthly budget.",
      inputSchema: { projectId },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => runAeoCheck(ctx, args)),
  );

  server.registerTool(
    "refresh_traffic",
    {
      title: "Refresh traffic",
      description: "Refresh traffic estimates. scope project uses the primary domain and can include saved competitors. scope prospect estimates prospectDomain, with an optional compareDomain, including on the Prospects project. Prospects itself is not a site. Cache-first unless refresh is true.",
      inputSchema: {
        projectId,
        scope: z.enum(["project", "prospect"]).optional().describe("project estimates the client domain. prospect estimates domains you pass in."),
        includeCompetitors: z.boolean().optional().describe("With scope project, also estimate saved competitor domains."),
        extraDomain: z.string().optional().describe("One extra domain when scope is project."),
        prospectDomain: z.string().optional().describe("Domain to estimate when scope is prospect."),
        compareDomain: z.string().optional().describe("Second domain when scope is prospect."),
        market,
        refresh,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => refreshTraffic(ctx, args)),
  );

  server.registerTool(
    "refresh_backlinks",
    {
      title: "Refresh backlinks",
      description: "Refresh backlink summary, referring domains, and links for a domain or page. target defaults to the primary domain. Pass the Prospects project id plus a target to check a domain that is not a client. Cache-first unless refresh is true.",
      inputSchema: {
        projectId,
        target: z.string().optional().describe("Domain or page URL. Defaults to the project's primary domain."),
        limit: z.number().int().optional().describe("Row cap for referring domains and links. Default 25, max 100."),
        refresh,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => callTool(() => refreshBacklinks(ctx, args)),
  );

  return server;
}

export async function handleMcpRequest(
  request: Request,
  env: NodeJS.ProcessEnv,
  loadContext: () => Promise<Omit<McpContext, "env">> | Omit<McpContext, "env">,
): Promise<Response> {
  const auth = authorizeMcp(env, request.headers.get("authorization"), request.headers.get("x-api-key"));
  if (!auth.ok) {
    return Response.json({ ok: false, error: auth.message }, { status: auth.status });
  }
  if (request.method === "GET") {
    return Response.json(
      { ok: false, error: "This MCP server is stateless. Send JSON-RPC with POST." },
      { status: 405, headers: { Allow: "POST, DELETE" } },
    );
  }
  if (request.method !== "POST" && request.method !== "DELETE") {
    return Response.json({ ok: false, error: "Method not allowed." }, { status: 405, headers: { Allow: "POST, DELETE" } });
  }
  const loaded = await loadContext();
  const server = createSeoMcpServer({ ...loaded, env });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await transport.close();
    await server.close();
  }
}
