export const VOICE_THREAD_KEY = 'boathouse.voice.thread'
/** Collapsed until the owner opens it. `1` is the session value for open. */
export const voiceThreadOpen = (stored: string | null): boolean => stored === '1'
export const voiceThreadStored = (open: boolean): string => (open ? '1' : '0')
