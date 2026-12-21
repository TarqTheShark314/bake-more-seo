import type { CmsApplyRequest, CmsConnector } from "@/lib/audits/cms-types";
import { AuditError, type CmsProvider } from "@/lib/audits/types";

export type { CmsApplyRequest, CmsApplyResult, CmsConnector } from "@/lib/audits/cms-types";

export function resolveCmsConnector(provider: CmsProvider, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch): CmsConnector {
  if (provider === "wordpress" && env.WP_BASE_URL && env.WP_USERNAME && env.WP_APP_PASSWORD) {
    return createWordPressConnector(env, fetchImpl);
  }
  if (provider === "shopify" && env.SHOPIFY_SHOP && env.SHOPIFY_ADMIN_TOKEN) {
    return createShopifyConnector(env, fetchImpl);
  }
  if (provider === "webflow" && env.WEBFLOW_API_TOKEN && env.WEBFLOW_COLLECTION_ID) {
    return createWebflowConnector(env, fetchImpl);
  }
  return createMockConnector(provider);
}

export function createMockConnector(provider: CmsProvider): CmsConnector {
  return {
    provider,
    mode: "mock",
    supportsDraft: true,
    async apply(request) {
      if (request.mode === "publish") {
        throw new AuditError(`${provider} mock connector cannot publish. Connect a live site and review the draft first.`);
      }
      return {
        provider,
        mode: "mock",
        published: false,
        wrote: false,
        externalId: null,
        preview: JSON.stringify(draftPayload(request), null, 2),
      };
    },
  };
}

function draftPayload(request: CmsApplyRequest) {
  return {
    provider: request.provider,
    url: request.url,
    field: request.field,
    value: request.value,
    status: "draft",
    published: false,
    note: "Preview only. No CMS write was sent.",
  };
}

export function createWordPressConnector(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): CmsConnector {
  const base = (env.WP_BASE_URL ?? "").replace(/\/$/, "");
  const user = env.WP_USERNAME ?? "";
  const password = env.WP_APP_PASSWORD ?? "";
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
  return {
    provider: "wordpress",
    mode: "live",
    supportsDraft: true,
    async apply(request) {
      assertPublishAllowed(request.mode, env);
      if (request.mode === "draft") {
        const body = {
          title: request.field === "title" ? request.value : `SEO draft for ${request.url}`,
          excerpt: request.field === "meta_description" ? request.value : `Draft meta for ${request.url}`,
          status: "draft",
          content: `Operator-approved SEO draft for ${request.url}. This does not replace the live page.`,
        };
        const created = await wpFetch(fetchImpl, `${base}/wp-json/wp/v2/posts`, auth, "POST", body);
        return {
          provider: "wordpress",
          mode: "live",
          published: false,
          wrote: true,
          externalId: created.id,
          preview: JSON.stringify(body, null, 2),
        };
      }
      const slug = slugFromUrl(request.url);
      const existing = await findWordPressId(fetchImpl, base, auth, slug);
      const body = request.field === "title" ? { title: request.value } : { excerpt: request.value };
      const updated = await wpFetch(fetchImpl, `${base}/wp-json/wp/v2/${existing.kind}/${existing.id}`, auth, "POST", body);
      return {
        provider: "wordpress",
        mode: "live",
        published: true,
        wrote: true,
        externalId: updated.id,
        preview: JSON.stringify(body, null, 2),
      };
    },
  };
}

export function createShopifyConnector(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): CmsConnector {
  const shop = (env.SHOPIFY_SHOP ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const token = env.SHOPIFY_ADMIN_TOKEN ?? "";
  return {
    provider: "shopify",
    mode: "live",
    supportsDraft: false,
    async apply(request) {
      const key = request.field === "title" ? "title_tag" : "description_tag";
      const preview = {
        note: "Shopify SEO fields update the live resource. Draft mode stores this preview and does not call Shopify.",
        metafield: { namespace: "global", key, type: "single_line_text_field", value: request.value },
        handle: slugFromUrl(request.url),
      };
      if (request.mode === "draft") {
        return { provider: "shopify", mode: "live", published: false, wrote: false, externalId: null, preview: JSON.stringify(preview, null, 2) };
      }
      assertPublishAllowed(request.mode, env);
      const handle = slugFromUrl(request.url);
      const lookup = await shopifyGraphql<{ pages: { edges: Array<{ node: { id: string } }> } }>(
        fetchImpl,
        shop,
        token,
        `query ($q: String!) { pages(first: 1, query: $q) { edges { node { id } } } }`,
        { q: `handle:${handle}` },
      );
      const ownerId = lookup.pages.edges[0]?.node.id;
      if (!ownerId) throw new AuditError(`Shopify has no page with handle ${handle}.`);
      const written = await shopifyGraphql<{ metafieldsSet: { metafields: Array<{ id: string }>; userErrors: Array<{ message: string }> } }>(
        fetchImpl,
        shop,
        token,
        `mutation ($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { metafields { id } userErrors { message } } }`,
        { metafields: [{ ownerId, namespace: "global", key, type: "single_line_text_field", value: request.value }] },
      );
      const failure = written.metafieldsSet.userErrors[0]?.message;
      if (failure) throw new AuditError(failure);
      return {
        provider: "shopify",
        mode: "live",
        published: true,
        wrote: true,
        externalId: written.metafieldsSet.metafields[0]?.id ?? null,
        preview: JSON.stringify(preview, null, 2),
      };
    },
  };
}

export function createWebflowConnector(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): CmsConnector {
  const token = env.WEBFLOW_API_TOKEN ?? "";
  const collectionId = env.WEBFLOW_COLLECTION_ID ?? "";
  return {
    provider: "webflow",
    mode: "live",
    supportsDraft: true,
    async apply(request) {
      const fieldData: Record<string, string> = {
        name: request.field === "title" ? request.value : slugFromUrl(request.url),
        slug: slugFromUrl(request.url),
      };
      if (request.field === "title") fieldData["seo-title"] = request.value;
      else fieldData["seo-description"] = request.value;
      if (request.mode === "draft") {
        const response = await fetchImpl(`https://api.webflow.com/v2/collections/${collectionId}/items`, {
          method: "POST",
          headers: webflowHeaders(token),
          body: JSON.stringify({ isDraft: true, fieldData }),
        });
        const payload = await readJson(response);
        if (!response.ok) throw new AuditError(`Webflow returned HTTP ${response.status}.`);
        const id = typeof payload.id === "string" ? payload.id : null;
        return {
          provider: "webflow",
          mode: "live",
          published: false,
          wrote: true,
          externalId: id,
          preview: JSON.stringify({ isDraft: true, fieldData }, null, 2),
        };
      }
      assertPublishAllowed(request.mode, env);
      const itemId = env.WEBFLOW_ITEM_ID?.trim();
      if (!itemId) throw new AuditError("Webflow publish needs WEBFLOW_ITEM_ID of the reviewed draft item.");
      const response = await fetchImpl(`https://api.webflow.com/v2/collections/${collectionId}/items/${itemId}`, {
        method: "PATCH",
        headers: webflowHeaders(token),
        body: JSON.stringify({ isDraft: false, fieldData }),
      });
      if (!response.ok) throw new AuditError(`Webflow returned HTTP ${response.status}.`);
      return {
        provider: "webflow",
        mode: "live",
        published: true,
        wrote: true,
        externalId: itemId,
        preview: JSON.stringify({ isDraft: false, fieldData }, null, 2),
      };
    },
  };
}

function assertPublishAllowed(mode: "draft" | "publish", env: NodeJS.ProcessEnv) {
  if (mode === "publish" && env.CMS_ALLOW_PUBLISH !== "1") {
    throw new AuditError("Publishing is disabled. Set CMS_ALLOW_PUBLISH=1 after the draft is reviewed.");
  }
}

function slugFromUrl(raw: string): string {
  try {
    const path = new URL(raw).pathname.split("/").filter(Boolean);
    return path[path.length - 1] ?? "home";
  } catch {
    return "home";
  }
}

async function findWordPressId(fetchImpl: typeof fetch, base: string, auth: string, slug: string): Promise<{ id: string; kind: "posts" | "pages" }> {
  for (const kind of ["posts", "pages"] as const) {
    const response = await fetchImpl(`${base}/wp-json/wp/v2/${kind}?slug=${encodeURIComponent(slug)}&status=draft,publish`, {
      headers: { authorization: auth, accept: "application/json" },
    });
    const payload = await readBody(response);
    if (!response.ok) throw new AuditError(`WordPress returned HTTP ${response.status}.`);
    const row = Array.isArray(payload) ? (payload[0] as { id?: number } | undefined) : undefined;
    if (row?.id) return { id: String(row.id), kind };
  }
  throw new AuditError(`WordPress has no post or page with slug ${slug}.`);
}

async function wpFetch(fetchImpl: typeof fetch, url: string, auth: string, method: string, body: unknown): Promise<{ id: string }> {
  const response = await fetchImpl(url, {
    method,
    headers: { authorization: auth, accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await readBody(response)) as { id?: number; message?: string };
  if (!response.ok || !payload.id) {
    throw new AuditError(payload.message ?? `WordPress returned HTTP ${response.status}.`);
  }
  return { id: String(payload.id) };
}

async function shopifyGraphql<T>(fetchImpl: typeof fetch, shop: string, token: string, query: string, variables: unknown): Promise<T> {
  const response = await fetchImpl(`https://${shop}/admin/api/2024-10/graphql.json`, {
    method: "POST",
    headers: { "x-shopify-access-token": token, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const payload = (await readJson(response)) as { data?: T; errors?: Array<{ message?: string }> };
  if (!response.ok || !payload.data) {
    throw new AuditError(payload.errors?.[0]?.message ?? `Shopify returned HTTP ${response.status}.`);
  }
  return payload.data;
}

function webflowHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" };
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  return JSON.parse(text) as unknown;
}

async function readJson(response: Response): Promise<{ id?: string } & Record<string, unknown>> {
  const payload = await readBody(response);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  return payload as { id?: string } & Record<string, unknown>;
}
