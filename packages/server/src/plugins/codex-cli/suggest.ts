/** Codex's predicted next message (`thread/sample`, CLI 0.165+): one throwaway request on the finished turn, no tools. */
export const SUGGEST_PROMPT = "Predict the human user's next message in their own words, under 20 words. Never mimic automatic notifications. If there's no clear follow-up, reply with nothing. Output only the message. Do not use tools."

/** '' when there is nothing worth offering, or the CLI is too old to know the method. */
export async function sampleSuggestion(request: (method: string, params: Record<string, unknown>) => Promise<unknown>, threadId: string, turnId: string): Promise<string> {
  try {
    const r = (await request('thread/sample', { threadId, expectedTurnId: turnId, turnTrigger: 'automation', prompt: SUGGEST_PROMPT, effort: 'low' })) as { text?: unknown } | undefined
    const text = typeof r?.text === 'string' ? r.text.trim() : ''
    return /[\p{L}\p{N}]/u.test(text) ? text : '' // asked for nothing, models send a dash or an ellipsis
  } catch { return '' }
}
