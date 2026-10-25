/** Which Bots show the "typing" dots: active Bots whose reply has no streamed text yet. Once text streams in, the growing message replaces the dots. */
export interface TypingEntry { agentId: string; authorAgentId?: string; sessionId?: string; body: { kind: string; streaming?: boolean; text?: string } }

export function typingBots(active: string[], entries: TypingEntry[], sessionId?: string): string[] {
  const streaming = new Set<string>()
  for (const e of entries) {
    if (e.body.kind !== 'assistant_text' || !e.body.streaming || !e.body.text) continue
    if (sessionId && e.sessionId && e.sessionId !== sessionId) continue
    streaming.add(e.authorAgentId ?? e.agentId)
  }
  return [...new Set(active)].filter((id) => !streaming.has(id))
}
