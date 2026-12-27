import { useBotWeb, type BotWebEntry } from './botWeb'
import { itemId, type StageItem } from './stage'

/** The live page card's state line. One per Bot page; see components of plugins/boathouse-browser/PageCard.tsx. */
export type PageState = 'driving' | 'yours' | 'needs' | 'done' | 'idle'
/** The same words in the chat card and the tab's bar, in two parts: what may be cut (a long Bot name), then what says the state after it. */
export const pageStateLabel = (s: PageState, name: string): [cut: string, end: string] => (s === 'driving' ? [name, ' is driving'] : [{ yours: "You're driving", needs: 'Needs you', done: 'Done', idle: 'Idle' }[s], ''])
/** Driving, Your turn and Needs you show the live thumbnail; Done folds to one line. */
export const pageExpanded = (s: PageState): boolean => s === 'driving' || s === 'yours' || s === 'needs'
/** An Idle page has nothing to say in the chat: no card. Display only, the page and its tab stay; the card is back as soon as the state changes. */
export const pageShown = (s: PageState): boolean => s !== 'idle'

/**
 * What a page is doing. Control and approvals are per Bot today (Control in the relay, `PendingApproval` has no tab), so they land on the page the Bot last acted on
 * (`acted`); every other page of that Bot is Done (its run ended there) or Idle. PR 2.2 / 2.3 make these per tab.
 * `held` is already per page (the tab's own hold, or the Bot's one hold on the acted page while its tab id is unknown), so Your turn does not need `acted`: a page the owner holds never reads Idle.
 */
export function pageState(i: { held: boolean; needs: boolean; working: boolean; done: boolean; acted: boolean; /** A handoff waits on this very tab. */ asked?: boolean }): PageState {
  if (i.held) return 'yours'
  if (i.asked) return 'needs'
  if (i.needs && i.acted) return 'needs'
  if (i.working && !i.held && i.acted) return 'driving'
  return i.done && !i.held && !i.working && !i.needs ? 'done' : 'idle'
}

/**
 * The one page this Bot is on (its card may say Driving, or Needs you for an approval): the page whose relay tab id (`t<guest id>`) is the feed's `tabId`. When no page is known to be that tab
 * (no feed yet, or a page whose guest id is not known yet), the newest page that could be it: the one clicked or typed on last, else the last opened. Never more than one, so a page
 * left from an earlier task does not say Driving beside the one the Bot is on.
 */
export function actedPage(entries: readonly Pick<BotWebEntry, 'key' | 'agentId' | 'wc'>[], botId: string, feedTabId: string | undefined, acts: Readonly<Record<string, { at: number } | undefined>>): string | undefined {
  const mine = entries.filter((e) => e.agentId === botId)
  const known = feedTabId ? mine.find((e) => e.wc !== undefined && `t${e.wc}` === feedTabId) : undefined
  if (known) return known.key
  const could = feedTabId ? mine.filter((e) => e.wc === undefined) : mine
  return could.reduce<(typeof could)[number] | undefined>((best, e) => (best && (acts[best.key]?.at ?? -1) > (acts[e.key]?.at ?? -1) ? best : e), undefined)?.key
}

/**
 * Where the page cards go in a chat: just above the answer that closes a turn that did work (the pages were opened before the answer, so the cards come first).
 * Returns the index of the first item of the closing run of assistant text, or -1 (a plain reply with no work before it, or a turn still running: the cards stay at the foot).
 */
export function pageCardSlot(items: readonly { type: string; entry?: { body: { kind: string } } }[]): number {
  let i = items.length
  while (i > 0 && items[i - 1]!.entry?.body.kind === 'assistant_text') i--
  return i < items.length && i > 0 && items[i - 1]!.entry?.body.kind !== 'user_message' ? i : -1
}

/** Pages the Bot has open. */
export const countPages = (entries: readonly Pick<BotWebEntry, 'agentId'>[], botId: string): number => entries.filter((e) => e.agentId === botId).length
/** HOOK for the top rail (PR 3): the "N pages" badge by Open. Not wired to any UI in the live-page-card PR. */
export const useBotPagesCount = (botId: string): number => countPages(useBotWeb().entries, botId)

/** The Stage item a page's Open should front. */
export const pageItemId = (e: Pick<BotWebEntry, 'key'>): StageItem['id'] => itemId('botweb', e.key)
