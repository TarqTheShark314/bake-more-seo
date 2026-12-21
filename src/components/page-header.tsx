import type { ReactNode } from "react";

export function PageHeader({
  kicker,
  title,
  description,
  actions,
}: {
  kicker?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  const parts = kicker?.split(" / ") ?? [];
  return (
    <header className="page-header">
      {parts.length > 0 ? (
        <p className="crumb">
          {parts.map((part, index) => (
            <span key={`${part}-${index}`}>
              {index > 0 ? <span aria-hidden> / </span> : null}
              {index === parts.length - 1 ? <b>{part}</b> : part}
            </span>
          ))}
        </p>
      ) : null}
      <div className="ph">
        <div className="min-w-0">
          <h1 className="page-title">{title}</h1>
          {description ? <div className="lede mt-1">{description}</div> : null}
        </div>
        {actions ? <div className="acts">{actions}</div> : null}
      </div>
    </header>
  );
}
