import type { ReactNode } from "react";

/** Client-facing chrome. No project list, spend, search, or helper. */
export function ShareFrame({ children }: { children: ReactNode }) {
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
        {children}
      </main>
    </div>
  );
}
