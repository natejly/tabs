// Owner webviews (by guest id) a Bot is driving right now. Pure state, no electron: the relay sets it, owner-only paths (saved-password fill) read it.
// While a tab is handed, the page is readable by the Bot, so a saved password must never be filled into it: it fills only on the owner's own click, after Take back.
const ids = new Set<number>()
export const setGuestHanded = (id: number, on: boolean): void => void (on ? ids.add(id) : ids.delete(id))
export const isGuestHanded = (id: unknown): boolean => typeof id === 'number' && ids.has(id)
export const HANDED_NO_FILL = 'Saved passwords are not available while a Bot is driving this tab. Take it back first.'
