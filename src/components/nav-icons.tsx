import type { ReactNode } from "react";

const svg = {
  width: 15,
  height: 15,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
  focusable: "false" as const,
};

function Icon({ children }: { children: ReactNode }) {
  return <svg {...svg}>{children}</svg>;
}

/** Stroke icons already used by the shell. Each name is one drawing. */
export const NAV_ICONS = {
  "layout-grid": () => (
    <Icon>
      <rect x="2" y="2" width="5" height="5" rx="1" />
      <rect x="9" y="2" width="5" height="5" rx="1" />
      <rect x="2" y="9" width="5" height="5" rx="1" />
      <rect x="9" y="9" width="5" height="5" rx="1" />
    </Icon>
  ),
  "layout-dashboard": () => (
    <Icon>
      <rect x="2" y="2" width="12" height="12" rx="1.5" />
      <path d="M2 6.2h12M6.2 6.2V14" />
    </Icon>
  ),
  target: () => (
    <Icon>
      <circle cx="8" cy="8" r="5.25" />
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5" />
    </Icon>
  ),
  "file-bar-chart": () => (
    <Icon>
      <path d="M4 2.5h5.2L13 6.2V13.5H4z" />
      <path d="M9 2.7V6h3.2M6.2 11.6V9.2M8.2 11.6V7.6M10.2 11.6V8.6" />
    </Icon>
  ),
  wallet: () => (
    <Icon>
      <rect x="2" y="4" width="12" height="8.5" rx="1.4" />
      <path d="M2 7.2h12" />
      <circle cx="11.2" cy="9.6" r="0.7" />
    </Icon>
  ),
  bell: () => (
    <Icon>
      <path d="M8 2.8a3.2 3.2 0 0 1 3.2 3.2v2.1l.9 1.6H3.9l.9-1.6V6A3.2 3.2 0 0 1 8 2.8z" />
      <path d="M6.6 12.2a1.5 1.5 0 0 0 2.8 0" />
    </Icon>
  ),
  globe: () => (
    <Icon>
      <circle cx="8" cy="8" r="5.25" />
      <path d="M8 2.75v10.5M2.75 8h10.5M3.6 5.2h8.8M3.6 10.8h8.8" />
    </Icon>
  ),
  activity: () => (
    <Icon>
      <path d="M1.8 8h2.4l1.5-3.2L8.2 11.2 9.8 8H14.2" />
    </Icon>
  ),
  link: () => (
    <Icon>
      <path d="M6.7 9.3 5.4 10.6a2.1 2.1 0 0 1-3-3L3.7 6.3" />
      <path d="M9.3 6.7 10.6 5.4a2.1 2.1 0 0 1 3 3L12.3 9.7" />
      <path d="M6.3 9.7 9.7 6.3" />
    </Icon>
  ),
  "map-pin": () => (
    <Icon>
      <path d="M8 14s4-3.2 4-6.2a4 4 0 1 0-8 0C4 10.8 8 14 8 14z" />
      <circle cx="8" cy="7.7" r="1.3" />
    </Icon>
  ),
  "file-check": () => (
    <Icon>
      <path d="M4 2.5h5.2L13 6.2V13.5H4z" />
      <path d="M9 2.7V6h3.2M6.2 9.1 7.6 10.5 10.3 7.8" />
    </Icon>
  ),
  "dollar-sign": () => (
    <Icon>
      <path d="M8 2.4v11.2" />
      <path d="M10.7 4.5c-.5-.8-1.4-1.2-2.6-1.2-1.6 0-2.6.8-2.6 1.8 0 2.3 5.2 1.2 5.2 3.5 0 1.1-1 1.9-2.7 1.9-1.3 0-2.3-.5-2.8-1.4" />
    </Icon>
  ),
  calendar: () => (
    <Icon>
      <rect x="2.4" y="3.4" width="11.2" height="10.2" rx="1.4" />
      <path d="M2.4 6.6h11.2M5.4 2.2v2.2M10.6 2.2v2.2" />
    </Icon>
  ),
  key: () => (
    <Icon>
      <circle cx="5.8" cy="8" r="2.5" />
      <path d="M8.1 8H13.4M11.4 8v1.8" />
    </Icon>
  ),
  zap: () => (
    <Icon>
      <path d="M8.8 1.8 3.6 8.6h3.8L6.6 14.2 12.4 7H8.4z" />
    </Icon>
  ),
  "trending-up": () => (
    <Icon>
      <path d="M2.2 11.4 6.1 7.6 8.4 9.8 13.6 4.2" />
      <path d="M9.4 4.2h4.2V8.4" />
    </Icon>
  ),
  swords: () => (
    <Icon>
      <path d="M3.2 3.2 12.8 12.8M12.8 3.2 3.2 12.8" />
      <path d="M3.2 5.4h2.2M10.6 5.4h2.2M3.2 10.6h2.2M10.6 10.6h2.2" />
    </Icon>
  ),
  "clipboard-check": () => (
    <Icon>
      <rect x="3.4" y="3" width="9.2" height="11" rx="1.2" />
      <path d="M6 3.1h4V4.6H6zM5.8 9.2 7.3 10.7 10.4 7.6" />
    </Icon>
  ),
  bot: () => (
    <Icon>
      <rect x="3" y="5" width="10" height="7.2" rx="1.6" />
      <path d="M8 5V2.8M5.2 12.2v1.3M10.8 12.2v1.3" />
      <circle cx="6.2" cy="8.5" r="0.7" />
      <circle cx="9.8" cy="8.5" r="0.7" />
    </Icon>
  ),
  "file-text": () => (
    <Icon>
      <path d="M4 2.5h5.2L13 6.2V13.5H4z" />
      <path d="M9 2.7V6h3.2M6 9h4M6 11.5h3" />
    </Icon>
  ),
  "at-sign": () => (
    <Icon>
      <circle cx="8" cy="8.2" r="2" />
      <path d="M10 8.2v1a1.3 1.3 0 0 0 2.5.5" />
      <circle cx="8" cy="8" r="5.25" />
    </Icon>
  ),
  sparkles: () => (
    <Icon>
      <path d="M8 1.8 8.9 5.6 12.8 6.5 8.9 7.4 8 11.2 7.1 7.4 3.2 6.5 7.1 5.6z" />
      <path d="M12.2 10.2 12.6 11.5 13.9 11.9 12.6 12.3 12.2 13.6 11.8 12.3 10.5 11.9 11.8 11.5z" />
    </Icon>
  ),
  plus: () => (
    <Icon>
      <path d="M8 3.5v9M3.5 8h9" />
    </Icon>
  ),
  upload: () => (
    <Icon>
      <path d="M8 10.6V3.4M5.2 6.2 8 3.4l2.8 2.8M3.2 12.6h9.6" />
    </Icon>
  ),
} as const satisfies Record<string, () => ReactNode>;

export type NavIconName = keyof typeof NAV_ICONS;

export function isNavIconName(name: string): name is NavIconName {
  return Object.prototype.hasOwnProperty.call(NAV_ICONS, name);
}

export function NavIcon({ name }: { name: NavIconName }) {
  const draw = NAV_ICONS[name];
  return draw();
}
