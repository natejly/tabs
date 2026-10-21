import type { AppRow } from '@grokbot/protocol'

/** Apps the tour may offer; a plugin with no catalog row has no card. */
export const CARD_IDS = ['google', 'imessage', 'push']
export const onboardingCards = (rows: AppRow[]): AppRow[] => rows.filter((r) => CARD_IDS.includes(r.id) && r.state !== 'ready')
export const connectedIds = (rows: AppRow[]): Set<string> => new Set(rows.filter((r) => r.state === 'ready').map((r) => r.id))
/** One-line benefit per card. */
export const CARD_COPY: Record<string, string> = {
  google: 'Mail, calendar and files. The Bot asks before it sends anything.',
  imessage: 'Read and reply to texts from your Mac. Sends wait for your OK.',
  push: 'Get a push when the Bot needs you.',
}
