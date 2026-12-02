// Owner webviews (by guest id) a Bot is driving right now. Pure state, no electron: the relay sets it, owner-only paths (saved-password fill) read it.
// While a tab is handed, the page is readable by the Bot, so a saved password must never be filled into it: it fills only on the owner's own click, after Take back.
const ids = new Set<number>()
const listeners: ((id: number, on: boolean) => void)[] = []
/** Told when a guest is handed or taken back (autofill uses it to clear what it filled before a Bot can read the page). */
export const onGuestHanded = (cb: (id: number, on: boolean) => void): void => void listeners.push(cb)
export const setGuestHanded = (id: number, on: boolean): void => { if (on) ids.add(id); else ids.delete(id); for (const cb of listeners) { try { cb(id, on) } catch { /* a listener never blocks the hand-over */ } } }
export const isGuestHanded = (id: unknown): boolean => typeof id === 'number' && ids.has(id)
export const HANDED_NO_FILL = 'Saved passwords are not available while a Bot is driving this tab. Take it back first.'
