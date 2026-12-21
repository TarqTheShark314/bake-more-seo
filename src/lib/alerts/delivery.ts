import type { AlertKind, Notification } from "@/lib/store/types";

/** These stay on the alerts page. They are never emailed or posted to Slack. */
const IN_APP_ONLY = new Set<AlertKind>(["job_failed", "gsc_sync", "rank_incomplete", "spend_waste"]);

export const DELIVERY_DISABLED = "Alert delivery is disabled. No email or Slack message is sent.";

export type DeliveryRequest = { channel: "email" | "slack"; url: string; body: string };

export function deliveryRequests(env: NodeJS.ProcessEnv, notices: Notification[]): DeliveryRequest[] {
  const deliverable = notices.filter((notice) => !IN_APP_ONLY.has(notice.kind));
  if (deliverable.length === 0) return [];
  const text = deliverable.map((notice) => `${notice.title}\n${notice.body}`).join("\n\n");
  const requests: DeliveryRequest[] = [];
  const emailTo = env.ALERT_EMAIL_TO?.trim() ?? "";
  const emailUrl = env.ALERT_EMAIL_URL?.trim() ?? "";
  if (env.ALERT_EMAIL_ENABLED === "1" && emailTo && emailUrl) {
    requests.push({
      channel: "email",
      url: emailUrl,
      body: JSON.stringify({ to: emailTo, subject: deliverable.length === 1 ? deliverable[0]!.title : `${deliverable.length} SEO alerts`, text }),
    });
  }
  const slackUrl = env.ALERT_SLACK_WEBHOOK_URL?.trim() ?? "";
  if (env.ALERT_SLACK_ENABLED === "1" && slackUrl) {
    requests.push({ channel: "slack", url: slackUrl, body: JSON.stringify({ text }) });
  }
  return requests;
}

/**
 * Email and Slack payloads are built by deliveryRequests.
 * Nothing is sent unless ALERT_DELIVERY_SEND=1 as well as the channel flag.
 * The default is off.
 */
export async function dispatchDelivery(
  env: NodeJS.ProcessEnv,
  notices: Notification[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ sent: false; reason: string } | { sent: true; channels: Array<"email" | "slack"> }> {
  const requests = deliveryRequests(env, notices);
  if (notices.length === 0) return { sent: false, reason: "No new alerts." };
  if (env.ALERT_DELIVERY_SEND !== "1" || requests.length === 0) return { sent: false, reason: DELIVERY_DISABLED };
  const channels: Array<"email" | "slack"> = [];
  for (const request of requests) {
    await fetchImpl(request.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: request.body,
    });
    channels.push(request.channel);
  }
  return { sent: true, channels };
}
