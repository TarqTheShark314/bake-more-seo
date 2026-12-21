"use client";

import Link from "next/link";
import { BrandStatus } from "@/components/brand-status";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const missingDb = error.message.includes("DATABASE_URL");
  return (
    <BrandStatus
      title="Something went wrong"
      message={missingDb ? "Set DATABASE_URL and run migrations before opening the dashboard." : "This page could not be shown."}
      action={
        <>
          <button type="button" onClick={reset} className="btn btn-primary">
            Try again
          </button>
          <Link href="/" className="btn btn-secondary">
            Back to projects
          </Link>
        </>
      }
    />
  );
}
