import { notFound } from "next/navigation";
import { MonthlyReportView } from "@/components/monthly-report";
import { sharePath } from "@/lib/reports/schedule";
import { getRuntime } from "@/server/runtime";

export const metadata = { title: "Monthly report", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

export default async function SharedMonthlyReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN.test(token)) notFound();
  const saved = await getRuntime().stores.monthlyReports.getByToken(token);
  if (!saved) notFound();
  return (
    <MonthlyReportView
      snapshot={saved.snapshot}
      projectId={saved.projectId}
      sharePath={sharePath(saved.token)}
      pdfHref={`/api/share/reports/${saved.token}`}
      showSave={false}
    />
  );
}
