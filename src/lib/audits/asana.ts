import { AuditError } from "@/lib/audits/types";

export type AsanaTask = { gid: string; url: string | null };

export type AsanaClient = {
  mode: "live" | "stub";
  createTask(input: { name: string; notes: string }): Promise<AsanaTask>;
};

export function createAsanaClient(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch): AsanaClient {
  const token = env.ASANA_ACCESS_TOKEN?.trim();
  const projectGid = env.ASANA_PROJECT_GID?.trim();
  if (!token || !projectGid) {
    return {
      mode: "stub",
      async createTask() {
        throw new AuditError("Asana is not configured. No task was created.");
      },
    };
  }
  return {
    mode: "live",
    async createTask(input) {
      const response = await fetchImpl("https://app.asana.com/api/1.0/tasks", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          data: {
            name: input.name.slice(0, 200),
            notes: input.notes,
            projects: [projectGid],
          },
        }),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new AuditError(`Asana returned HTTP ${response.status}. ${text.slice(0, 180)}`);
      }
      const payload = JSON.parse(text) as { data?: { gid?: string; permalink_url?: string } };
      const gid = payload.data?.gid;
      if (!gid) throw new AuditError("Asana did not return a task id.");
      return { gid, url: payload.data?.permalink_url ?? null };
    },
  };
}
