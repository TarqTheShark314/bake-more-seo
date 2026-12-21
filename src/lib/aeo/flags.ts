/** A flag is on only when the variable is exactly `1`. Empty and unset stay off. */
export function flagOn(env: Record<string, string | undefined>, name: string): boolean {
  return env[name] === "1";
}

export const AEO_AI_MODE_FLAG = "AEO_AI_MODE_ENABLED";
export const AEO_KEYWORD_VOLUME_FLAG = "AEO_AI_KEYWORD_VOLUME_ENABLED";
export const AEO_VISIBILITY_FLAG = "AEO_VISIBILITY_ENABLED";
export const AEO_MENTION_INDEX_FLAG = "AEO_MENTION_INDEX_ENABLED";
export const AEO_PROMPT_RESEARCH_FLAG = "AEO_PROMPT_RESEARCH_ENABLED";
