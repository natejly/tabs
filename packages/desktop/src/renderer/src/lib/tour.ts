/** Hand-off from the welcome tour to Settings > Apps: which app to open on arrival (read once). */
let pending: string | null = null
export const openAppNext = (id: string): void => { pending = id }
export const takeOpenApp = (): string | null => { const p = pending; pending = null; return p }
