import type { AppRow } from '@boathouse/protocol'

/** Apps the tour may offer; a plugin with no catalog row has no card. */
export const CARD_IDS = ['google', 'imessage', 'push']
export const onboardingCards = (rows: AppRow[]): AppRow[] => rows.filter((r) => CARD_IDS.includes(r.id) && r.state !== 'ready')
/** The server ships the iMessage plugin, so its real card shows. Only an older server without the plugin has no catalog row; then step 4 shows a static 'Coming soon' card (never counts as a real card). */
export const imessageComingSoon = (rows: AppRow[]): boolean => !rows.some((r) => r.id === 'imessage')
export const connectedIds = (rows: AppRow[]): Set<string> => new Set(rows.filter((r) => r.state === 'ready').map((r) => r.id))
export const TAILSCALE_DOWNLOAD = 'https://tailscale.com/download'

/** One-line benefit per card. */
export const CARD_COPY: Record<string, string> = {
  google: 'Mail, calendar and files. The Bot asks before it sends anything.',
  imessage: 'Read and reply to texts from your Mac. Sends wait for your OK.',
  push: 'Get a push when the Bot needs you.',
}

/** The no-key banner: one sentence, what to do and where (a unit test caps its length). */
export const NO_KEY_NOTE = 'Some features run locally at lower quality; add an API key in Settings › Bots & Models.'
