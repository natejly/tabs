import { env, type Rec } from './store.js'

/** How long after the owner's last message or keystroke a session counts as in active use by them. A Bot's `stop` inside it needs the owner's card. */
export const OWNER_ACTIVE_MS = 10 * 60_000
/** The owner sent this session input (a message, a steer, or a pty keystroke) within OWNER_ACTIVE_MS. */
export const ownerActive = (s: Pick<Rec, 'ownerInputAt'>): boolean => s.ownerInputAt !== undefined && env.now() - s.ownerInputAt < OWNER_ACTIVE_MS

/** A shorter window: the owner is probably mid-line in the terminal, so a Bot's text is not typed into it. */
export const OWNER_TYPING_MS = 30_000
export const ownerTyping = (s: Pick<Rec, 'ownerInputAt'>): boolean => s.ownerInputAt !== undefined && env.now() - s.ownerInputAt < OWNER_TYPING_MS
