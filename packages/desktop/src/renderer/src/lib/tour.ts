/** Hand-off from the welcome tour to the Apps page: which app to open on arrival (read once). */
let pending: string | null = null
export const openAppNext = (id: string): void => { pending = id }
export const takeOpenApp = (): string | null => { const p = pending; pending = null; return p }
