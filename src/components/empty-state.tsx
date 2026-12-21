import Link from "next/link";

export function EmptyState({
  title,
  description,
  action,
  titleAs = "p",
}: {
  title: string;
  description?: string;
  action?: { href: string; label: string };
  titleAs?: "h1" | "p";
}) {
  const Title = titleAs;
  return (
    <div className="empty-state">
      <img src="/brand/bmp-mark-color.png" alt="" width={64} height={64} />
      <Title className={titleAs === "h1" ? "page-title" : "section-title"}>{title}</Title>
      {description ? <p className="lede max-w-md">{description}</p> : null}
      {action ? (
        <Link href={action.href} className="btn btn-primary mt-2">
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}
