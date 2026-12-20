import type { Session } from 'electron'

/** The Private profile's session: in memory, and nothing it does is recorded anywhere (downloads list, site settings, zoom, popup and app-link answers). Electron-free beyond the type, so web.ts, popups.ts and pageDialogs.ts all import it without a cycle. */
const privateSessions = new WeakSet<Session>()
export const markPrivateSession = (s: Session): void => { privateSessions.add(s) }
export const isPrivateSession = (s: Session): boolean => privateSessions.has(s)
