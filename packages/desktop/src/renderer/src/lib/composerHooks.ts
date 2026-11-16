/**
 * Generic composer hook: a plugin may take over a message before it is sent as a normal prompt (the "@ this page" hand-off does).
 * A hook returns a promise when it handled the text (the composer clears and does not send), or null to let the next one, then the normal send, go on.
 */
export type SendHook = (agentId: string, text: string) => Promise<unknown> | null
const hooks = new Set<SendHook>()
export const onComposerSend = (h: SendHook): (() => void) => { hooks.add(h); return () => void hooks.delete(h) }
export function interceptSend(agentId: string, text: string): Promise<unknown> | null {
  for (const h of hooks) { const r = h(agentId, text); if (r) return r }
  return null
}
