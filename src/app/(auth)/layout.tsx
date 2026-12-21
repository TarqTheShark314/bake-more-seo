export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-frame">
      <header className="share-bar">
        <img src="/brand/bmp-mark-color.png" alt="" width={28} height={28} />
        <span>
          <b>Bake More SEO</b>
          <small>Agency sign-in</small>
        </span>
      </header>
      <main id="main" className="auth-main">
        {children}
      </main>
    </div>
  );
}
