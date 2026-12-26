export const SHORT_TTL = 5 * 60_000
export const LONG_TTL = 60 * 60_000

type Usage = { cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number } | null }

/**
 * How long the prompt cache lives. What a request actually wrote says it best; a request that only read the cache says nothing, so the last answer stands.
 * Before any write: an hour on a claude.ai subscription sign-in, five minutes on an API key, Bedrock or Vertex.
 */
export function cacheTtlOf(usage: unknown, sign: { keySource?: string | undefined; plan: boolean; env: Record<string, string | undefined> }, last?: number): number {
  const w = (usage as Usage).cache_creation
  if (w?.ephemeral_1h_input_tokens) return LONG_TTL
  if (w?.ephemeral_5m_input_tokens) return SHORT_TTL
  if (last) return last
  const env = { ...process.env, ...sign.env }
  const other = env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX || sign.env.ANTHROPIC_API_KEY || sign.env.ANTHROPIC_AUTH_TOKEN
  return sign.plan && !other && (sign.keySource === 'none' || sign.keySource === 'oauth') ? LONG_TTL : SHORT_TTL
}
