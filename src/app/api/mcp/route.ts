import { handleMcpRequest } from "@/lib/mcp/server";
import { getRuntime } from "@/server/runtime";

// Same Hobby Fluid ceiling as the audit route. run_site_audit returns immediately and
// continues the crawl in after(). A pass still stops one save buffer before this limit.
export const maxDuration = 300;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  return handleMcpRequest(request, process.env, () => {
    const app = getRuntime();
    return {
      stores: app.stores,
      client: app.client,
      config: app.config,
      budgetSource: app.budgetSource,
    };
  });
}

export { handle as POST, handle as GET, handle as DELETE };
