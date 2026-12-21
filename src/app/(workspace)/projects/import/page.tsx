import { importClientPackAction } from "@/app/actions/client-pack";
import { requireUser } from "@/lib/auth/guard";
import { ClientPackForm } from "@/components/client-pack-form";
import { PageHeader } from "@/components/page-header";

export const metadata = { title: "Import client pack" };

export default async function ImportClientPackPage() {
  await requireUser();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Import client pack"
        description="CSV or JSON, including a Semrush-style export of about 70 projects. Rows match on the primary domain. Blank cells leave the stored value. Seed keywords are never taken from the domain name. One bad row is reported and the rest still import."
      />
      <div className="mx-auto max-w-3xl">
        <ClientPackForm action={importClientPackAction} />
      </div>
    </div>
  );
}
