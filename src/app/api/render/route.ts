import { launchChromiumSession } from "@/lib/audits/chromium-launch";
import { handleRenderRequest } from "@/lib/audits/render-host";
import { getRuntime, isUuid } from "@/server/runtime";

// One navigation. The audit function keeps its own 300s budget and does not launch the browser.
export const maxDuration = 60;

export async function POST(request: Request) {
  return handleRenderRequest(request, process.env, launchChromiumSession, {
    lookupProjectDomain: async (projectId) => {
      if (!isUuid(projectId)) return null;
      const project = await getRuntime().stores.projects.get(projectId);
      return project?.primaryDomain ?? null;
    },
  });
}
