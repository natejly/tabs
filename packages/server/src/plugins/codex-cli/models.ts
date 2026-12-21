export interface Listed { id: string; model?: string; displayName?: string; hidden?: boolean; isDefault?: boolean; supportedReasoningEfforts?: { reasoningEffort?: string }[] }

/**
 * The model for a session: the wanted one when Codex lists it, else Codex's own default (undefined = let Codex choose). The wanted model is the session's own or the Bot's;
 * another provider's id ('anthropic:claude-...') or a Claude alias ('sonnet') is not something Codex can run, so it falls through to Codex's default.
 */
export function matchListedModel(listed: Listed[], want: string | undefined): { model?: string; wanted?: string; fromBot: boolean } {
  const w = want?.trim().replace(/^openai:/, '').replace(/^codex:/, '')
  if (!w) return { fromBot: false }
  const hit = listed.find((m) => m.id === w || m.model === w)
  return hit ? { model: hit.model ?? hit.id, wanted: w, fromBot: true } : { wanted: w, fromBot: false }
}
