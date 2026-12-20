/** Scroll position of each open file, kept per session while the app runs (T3 keeps it per thread): a file tab you leave and come back to lands where you were. */
const seen = new Map<string, number>()
const key = (sessionId: string, path: string): string => `${sessionId}\n${path}`
export const rememberScroll = (sessionId: string, path: string, top: number): void => void (top > 0 ? seen.set(key(sessionId, path), Math.round(top)) : seen.delete(key(sessionId, path)))
export const scrollOf = (sessionId: string, path: string): number => seen.get(key(sessionId, path)) ?? 0
