"use client";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const missingDb = error.message.includes("DATABASE_URL");
  return (
    <div role="alert" className="card border-destructive/30 bg-severity-critical-bg px-6 py-8">
      <h1 className="page-title text-severity-critical">Something went wrong</h1>
      <p className="mt-2 text-[13px] text-foreground">{missingDb ? "Set DATABASE_URL and run migrations before opening the dashboard." : error.message}</p>
      <button type="button" onClick={reset} className="btn btn-danger mt-4">
        Try again
      </button>
    </div>
  );
}
