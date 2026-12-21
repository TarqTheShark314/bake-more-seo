import type { PageFetcher, RawResponse } from "@/lib/audits/fetch";
import { canonicalizeUrl } from "@/lib/audits/url";

function words(count: number): string {
  const bank = "riverbend field notes cover soil water seasons valley garden beds compost frost depth mulch paths".split(" ");
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) out.push(bank[i % bank.length] ?? "notes");
  return out.join(" ");
}

function page(body: string, status = 200, headers: Record<string, string> = {}): RawResponse {
  return {
    url: "",
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
    body,
  };
}

function document(input: {
  title: string;
  description?: string | null;
  canonical: string;
  robots?: string;
  h1?: string[];
  h2?: string[];
  paragraphs?: string[];
  links?: Array<{ href: string; text: string }>;
  imagesMissingAlt?: number;
  imagesWithAlt?: number;
  jsonLd?: string[];
  listSteps?: number;
  extra?: string;
}): string {
  const h1 = (input.h1 ?? [input.title]).map((value) => `<h1>${value}</h1>`).join("");
  const h2 = (input.h2 ?? []).map((value) => `<h2>${value}</h2>`).join("");
  const paragraphs = (input.paragraphs ?? [`<p>${words(40)}</p>`]).join("");
  const links = (input.links ?? [{ href: "/", text: "Home" }]).map((link) => `<a href="${link.href}">${link.text}</a>`).join(" ");
  const missing = Array.from({ length: input.imagesMissingAlt ?? 0 }, () => "<img src=\"/plot.jpg\">").join("");
  const present = Array.from({ length: input.imagesWithAlt ?? 0 }, () => "<img src=\"/plot.jpg\" alt=\"Garden bed\">").join("");
  const scripts = (input.jsonLd ?? [])
    .map((block) => `<script type="application/ld+json">${block}</script>`)
    .join("");
  const steps =
    input.listSteps && input.listSteps > 0
      ? `<ol>${Array.from({ length: input.listSteps }, (_, index) => `<li>Step ${index + 1}</li>`).join("")}</ol>`
      : "";
  const description =
    input.description === null || input.description === undefined
      ? ""
      : `<meta name="description" content="${input.description}">`;
  const robots = input.robots ? `<meta name="robots" content="${input.robots}">` : "";
  return `<!doctype html><html><head><title>${input.title}</title>${description}${robots}<link rel="canonical" href="${input.canonical}">${scripts}</head><body>${h1}${h2}${paragraphs}${steps}${links}${missing}${present}${input.extra ?? ""}</body></html>`;
}

/** Local HTML site used by mock audits and tests. Host is rewritten per project. */
export function createFixtureFetcher(domain: string): PageFetcher {
  const origin = `https://${domain}`;
  const org = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Riverbend",
    url: `${origin}/`,
  });
  const article = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: "Riverbend field notes from the valley",
  });
  const webPage = (name: string) =>
    JSON.stringify({ "@context": "https://schema.org", "@type": "WebPage", name });
  const responses = new Map<string, RawResponse>();

  const put = (url: string, response: RawResponse) => {
    const key = canonicalizeUrl(url);
    if (key) responses.set(key, { ...response, url: key });
  };

  put(
    `${origin}/robots.txt`,
    page(
      `User-agent: *\nDisallow: /private\nCrawl-delay: 0\nSitemap: ${origin}/sitemap.xml\nUser-agent: GPTBot\nDisallow: /\n`,
      200,
      { "content-type": "text/plain" },
    ),
  );

  const paths = [
    "/",
    "/about",
    "/faq",
    "/how-to-start",
    "/blog/river-notes",
    "/blog/notes-archive",
    "/contact",
    "/legacy",
    "/gone",
    "/canonical-off",
    "/noindex",
    "/redirect-me",
    "/chain",
    "/app",
    "/policy",
    "/services",
  ];
  put(
    `${origin}/sitemap.xml`,
    page(
      `<?xml version="1.0"?><urlset>${paths
        .filter((path) => path !== "/chain" && path !== "/redirect-me")
        .map((path) => `<url><loc>${path === "/legacy" ? `http://${domain}/legacy` : `${origin}${path === "/" ? "/" : path}`}</loc></url>`)
        .join("")}</urlset>`,
      200,
      { "content-type": "application/xml" },
    ),
  );

  const homeLinks = [
    { href: "/about", text: "About" },
    { href: "/faq", text: "FAQ" },
    { href: "/how-to-start", text: "How to start" },
    { href: "/blog/river-notes", text: "Notes" },
    { href: "/blog/notes-archive", text: "Archive" },
    { href: "/contact", text: "Contact" },
    { href: `http://${domain}/legacy`, text: "Legacy" },
    { href: "/gone", text: "Missing page" },
    { href: "/canonical-off", text: "Canonical" },
    { href: "/noindex", text: "Draft" },
    { href: "/redirect-me", text: "Redirect" },
    { href: "/chain", text: "Chain" },
    { href: "/app", text: "App" },
    { href: "/services", text: "Services" },
    { href: "/private", text: "Private" },
  ];

  put(
    `${origin}/`,
    page(
      document({
        title: "Riverbend Field Notes",
        description: "Field notes on soil, water, and garden beds from the Riverbend valley, written for our own sites.",
        canonical: `${origin}/`,
        h1: ["Riverbend Field Notes"],
        h2: ["This season", "The beds"],
        paragraphs: [`<p>${words(180)}</p>`],
        links: homeLinks,
        imagesMissingAlt: 1,
        jsonLd: [org],
      }),
    ),
  );
  put(
    `${origin}/about`,
    page(
      document({
        title: "About",
        description: null,
        canonical: `${origin}/about`,
        h1: [],
        paragraphs: [`<p>${words(40)}</p>`],
        links: [{ href: "/", text: "Home" }],
        jsonLd: [JSON.stringify({ "@context": "https://schema.org", "@type": "Organization", name: "Valley Pies" })],
      }),
    ),
  );
  put(
    `${origin}/faq`,
    page(
      document({
        title: "FAQ — Riverbend",
        description: "Answers to common questions about planting dates, bed depth, and soil mix at Riverbend.",
        canonical: `${origin}/faq`,
        h1: ["FAQ"],
        h2: ["When should I plant?", "How deep is the bed?", "What soil mix works?"],
        paragraphs: [`<p>${words(80)}</p>`, `<p>${words(50)}</p>`],
        links: [{ href: "/", text: "Home" }],
      }),
    ),
  );
  put(
    `${origin}/how-to-start`,
    page(
      document({
        title: "How to start a Riverbend garden",
        description: "A short guide to marking beds, mixing soil, watering, and mulching a new Riverbend garden.",
        canonical: `${origin}/how-to-start`,
        h1: ["How to start a Riverbend garden"],
        h2: ["Mark the beds", "Mix the soil"],
        paragraphs: [`<p>${words(120)}</p>`],
        listSteps: 4,
        links: [{ href: "/", text: "Home" }],
        jsonLd: [webPage("How to start a Riverbend garden")],
      }),
    ),
  );
  put(
    `${origin}/blog/river-notes`,
    page(
      document({
        title: "Riverbend field notes from the valley",
        description: "A single field note on frost dates, mulch, and the valley beds we keep for the demo project.",
        canonical: `${origin}/blog/river-notes`,
        h1: ["Riverbend field notes from the valley"],
        h2: ["Frost", "Mulch"],
        paragraphs: [`<p>${words(40)}</p>`, `<p>${words(140)}</p>`],
        links: [{ href: "/", text: "Home" }],
        jsonLd: [article],
      }),
    ),
  );
  put(
    `${origin}/blog/notes-archive`,
    page(
      document({
        title: "Riverbend field notes from the valley",
        description: "Older Riverbend notes gathered on one page without a clear answer heading for the demo audit.",
        canonical: `${origin}/blog/notes-archive`,
        h1: ["Riverbend field notes from the valley"],
        h2: [],
        paragraphs: [`<p>${words(90)}</p>`, `<p>${words(80)}</p>`],
        links: [{ href: "/", text: "Home" }],
      }),
    ),
  );
  put(
    `${origin}/contact`,
    page(
      document({
        title: "Contact Riverbend",
        description: "How to reach the Riverbend demo garden. This page is a dead end with images that lack alt text.",
        canonical: `${origin}/contact`,
        h1: ["Contact Riverbend", "Write to the garden"],
        h2: ["Visiting"],
        paragraphs: [`<p>${words(120)}</p>`],
        links: [],
        imagesMissingAlt: 3,
        jsonLd: [webPage("Contact Riverbend")],
      }),
    ),
  );
  put(
    `http://${domain}/legacy`,
    page(
      document({
        title: "Legacy Riverbend notes",
        description: "An old HTTP page kept in the demo fixture so the audit can flag a page that is not served over HTTPS.",
        canonical: `http://${domain}/legacy`,
        h1: ["Legacy Riverbend notes"],
        h2: ["Old host"],
        paragraphs: [`<p>${words(120)}</p>`],
        links: [{ href: `${origin}/`, text: "Home" }],
        jsonLd: [webPage("Legacy Riverbend notes")],
      }),
    ),
  );
  put(`${origin}/gone`, page("<!doctype html><html><head><title>Not found</title></head><body><h1>Not found</h1></body></html>", 404));
  put(
    `${origin}/canonical-off`,
    page(
      document({
        title: "Canonical points elsewhere",
        description: "This demo page declares a canonical on a different host so the audit can flag the mismatch.",
        canonical: "https://evil.example/page",
        h1: ["Canonical points elsewhere"],
        h2: ["Why it matters"],
        paragraphs: [`<p>${words(120)}</p>`],
        links: [{ href: "/", text: "Home" }],
        jsonLd: [webPage("Canonical points elsewhere")],
      }),
    ),
  );
  put(
    `${origin}/noindex`,
    page(
      document({
        title: "Hidden draft",
        description: "A noindex draft that should not collect on-page findings in the demo audit.",
        canonical: `${origin}/noindex`,
        robots: "noindex, nofollow",
        h1: ["Hidden draft"],
        paragraphs: [`<p>${words(40)}</p>`],
        links: [{ href: "/", text: "Home" }],
      }),
    ),
  );
  put(`${origin}/redirect-me`, page("", 301, { location: "/about", "content-type": "text/plain" }));
  put(`${origin}/chain`, page("", 301, { location: "/redirect-me", "content-type": "text/plain" }));
  put(
    `${origin}/app`,
    page(
      `<!doctype html><html><head><title></title></head><body><div id="__next"></div><noscript>Enable JavaScript to view this page.</noscript><script src="/app.js"></script></body></html>`,
    ),
  );
  put(
    `${origin}/policy`,
    page(
      document({
        title: "Riverbend garden policy",
        description: "A sitemap-only policy page with structured data that does not parse, used by the demo audit.",
        canonical: `${origin}/policy`,
        h1: ["Garden policy"],
        h2: ["Use of the beds"],
        paragraphs: [`<p>${words(130)}</p>`],
        links: [{ href: "/", text: "Home" }],
        jsonLd: ['{ "not": ', JSON.stringify({ "@context": "https://schema.org", name: "Garden policy" })],
      }),
    ),
  );
  put(
    `${origin}/services`,
    page(
      document({
        title: "Riverbend watershed restoration planning services for towns and schools",
        description:
          "A deliberately long meta description for the Riverbend demo audit that keeps going past the useful length for a search snippet so the on-page rule has a clear, single signal to report.",
        canonical: `${origin}/services`,
        h1: ["Restoration planning"],
        h2: ["Towns", "Schools"],
        paragraphs: [`<p>${words(140)}</p>`],
        links: [{ href: "/", text: "Home" }],
        jsonLd: [webPage("Restoration planning")],
      }),
    ),
  );
  put(
    `${origin}/private`,
    page(document({ title: "Private", description: "Should not be fetched.", canonical: `${origin}/private`, paragraphs: [`<p>secret</p>`] })),
  );

  return {
    async fetch(url: string): Promise<RawResponse> {
      const key = canonicalizeUrl(url);
      const found = key ? responses.get(key) : undefined;
      if (!found) {
        return { url: key ?? url, status: 404, headers: { "content-type": "text/html" }, body: "<!doctype html><title>Not found</title>" };
      }
      return { ...found, url: key ?? url };
    },
  };
}
