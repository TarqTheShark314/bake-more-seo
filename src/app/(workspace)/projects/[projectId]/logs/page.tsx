import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { BotLogWorkspace } from "@/components/bot-log-workspace";
import { loadProject } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Bot logs" };

export default async function BotLogsPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  return <BotLogWorkspace projectId={project.id} />;
}
