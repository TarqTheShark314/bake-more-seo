export type ContentLlmProvider = "grokbot" | "anthropic" | "openai";

export function resolveContentLlmProvider(env: Record<string, string | undefined>): ContentLlmProvider {
  const provider = env.CONTENT_LLM_PROVIDER?.trim().toLowerCase() ?? "";
  if (provider === "grokbot") return "grokbot";
  if (provider === "anthropic") return "anthropic";
  return "openai";
}
