export function AuthScreen({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <section className="card auth-card">
      <h1>{title}</h1>
      {children}
      {footer ? <div className="auth-switch">{footer}</div> : null}
    </section>
  );
}
