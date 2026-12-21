export function botWebhookConfig(env: Record<string, string | undefined>, names: { url: string; key: string }) {
  const url = env[names.url]?.trim() ?? "";
  const key = env[names.key]?.trim() ?? "";
  const missing = [!url ? names.url : null, !key ? names.key : null].filter(Boolean) as string[];
  if (missing.length) return { ok: false as const, missing };
  return { ok: true as const, url, key };
}

export function helperWebhookConfig(env: Record<string, string | undefined>) {
  return botWebhookConfig(env, { url: "HELPER_BOT_WEBHOOK_URL", key: "HELPER_BOT_WEBHOOK_KEY" });
}

export function contentBotWebhookConfig(env: Record<string, string | undefined>) {
  return botWebhookConfig(env, { url: "CONTENT_BOT_WEBHOOK_URL", key: "CONTENT_BOT_WEBHOOK_KEY" });
}

type WebhookFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function postBotWebhook(input: {
  url: string;
  key: string;
  body: Record<string, unknown>;
  fetchImpl?: WebhookFetch;
}): Promise<{ ok: boolean; status: number }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const res = await fetchImpl(input.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.key}`,
      "X-Automation-Key": input.key,
    },
    body: JSON.stringify(input.body),
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  return { ok: res.ok, status: res.status };
}

export function postHelperWebhook(input: {
  url: string;
  key: string;
  body: Record<string, unknown>;
  fetchImpl?: WebhookFetch;
}): Promise<{ ok: boolean; status: number }> {
  return postBotWebhook(input);
}
