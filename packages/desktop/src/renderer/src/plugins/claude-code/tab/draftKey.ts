/** Draft store key for a coding session's composer: its own namespace, so a session id never collides with a Bot's draft. */
export const sessionDraftKey = (sessionId: string): string => `code:${sessionId}`
