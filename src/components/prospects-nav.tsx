"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavIcon, type NavIconName } from "@/components/nav-icons";
import { PageHeader } from "@/components/page-header";

export const PROSPECT_NAV: Array<{ href: string; label: string; icon: NavIconName }> = [
  { href: "/prospects", label: "Domain", icon: "globe" },
  { href: "/prospects/traffic", label: "Traffic", icon: "activity" },
  { href: "/prospects/backlinks", label: "Backlinks", icon: "link" },
];

export function ProspectsHeader() {
  const pathname = usePathname();
  const kicker = pathname.startsWith("/prospects/backlinks") ? "Backlinks" : pathname.startsWith("/prospects/traffic") ? "Traffic" : "Domain";
  return (
    <PageHeader
      kicker={kicker}
      title="Prospects"
      description="Look up any domain. Spend hits the shared Prospects budget — not a client project."
    />
  );
}

export function ProspectsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Prospects" className="subtabs">
      {PROSPECT_NAV.map((link) => {
        const active = pathname === link.href;
        return (
          <Link key={link.href} href={link.href} className="subtab" aria-current={active ? "page" : undefined}>
            <NavIcon name={link.icon} />
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
