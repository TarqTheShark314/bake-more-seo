import type { ReactNode } from "react";

/** Standalone branded page. No project list, spend, or workspace shell. */
export function BrandStatus({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="share-frame">
      <header className="share-bar">
        <img src="/brand/bmp-mark-color.png" alt="" width={28} height={28} />
        <span>
          <b>Bake More SEO</b>
          <small>fresh-baked rankings</small>
        </span>
      </header>
      <main id="main" className="share-main">
        <section className="card mx-auto max-w-lg space-y-3 p-5">
          <h1 className="page-title">{title}</h1>
          <p className="lede">{message}</p>
          {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
        </section>
      </main>
    </div>
  );
}
