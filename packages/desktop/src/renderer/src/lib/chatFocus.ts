import { useEffect, useId, useSyncExternalStore } from 'react'

/** Which chat is "the focused one" while several are visible (the Bot chat plus chat tabs on the Stage). Under Liquid Glass only that chat draws the blurred edge strips (blur budget); the rest keep the solid backing. */
let focusId: string | null = null
const subs = new Set<() => void>()
const sub = (f: () => void) => { subs.add(f); return () => void subs.delete(f) }
export const setChatFocus = (id: string | null) => { if (id !== focusId) { focusId = id; subs.forEach((f) => f()) } }
/** No chat tab has focus (null): the Bot's own (not read-only) chat is the focused one. Otherwise only the chat tab with that id. */
export const isChatFocused = (focus: string | null, id: string, readOnly: boolean) => (focus ? focus === id : !readOnly)

export function useChatFocus(readOnly: boolean) {
  const id = useId()
  const focus = useSyncExternalStore(sub, () => focusId)
  useEffect(() => () => { if (focusId === id) setChatFocus(null) }, [id])
  return { focused: isChatFocused(focus, id, readOnly), claim: () => setChatFocus(readOnly ? id : null) }
}
