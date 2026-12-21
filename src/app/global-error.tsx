"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#f6f7f9", color: "#0f1a1f", fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif" }}>
        <header style={{ display: "flex", alignItems: "center", gap: 10, height: 56, padding: "0 20px", background: "#fff", borderBottom: "1px solid #e4e7ec" }}>
          <img src="/brand/bmp-mark-color.png" alt="" width={28} height={28} />
          <strong>Bake More SEO</strong>
        </header>
        <main style={{ padding: 24 }}>
          <section style={{ maxWidth: 32 * 16, margin: "0 auto", background: "#fff", border: "1px solid #e4e7ec", borderRadius: 12, padding: 20 }}>
            <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>Something went wrong</h1>
            <p style={{ margin: "0 0 16px", color: "#667085" }}>This page could not be shown.</p>
            <button type="button" onClick={reset} style={{ height: 34, padding: "0 13px", borderRadius: 8, border: "1px solid #0672b0", background: "#078dd5", color: "#fff", fontWeight: 600 }}>
              Try again
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}
