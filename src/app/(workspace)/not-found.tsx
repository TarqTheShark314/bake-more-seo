import { EmptyState } from "@/components/empty-state";
import { requireUser } from "@/lib/auth/guard";

export default async function NotFound() {
  await requireUser();
  return (
    <EmptyState
      title="Not found"
      titleAs="h1"
      description="That project is not in this workspace."
      action={{ href: "/", label: "Back to projects" }}
    />
  );
}
