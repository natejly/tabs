import { useBotWeb, type BotWebEntry } from './botWeb'
import { itemId, type StageItem } from './stage'

/** The live page card's state line. One per Bot page; see components of plugins/boathouse-browser/PageCard.tsx. */
export type PageState = 'driving' | 'yours' | 'needs' | 'done' | 'idle'
/** The same words in the chat card and the tab's bar. */
export const pageStateLabel = (s: PageState, name: string): string => (s === 'driving' ? `${name} is driving` : { yours: "You're driving", needs: 'Needs you', done: 'Done', idle: 'Idle' }[s])
/** Driving, Your turn and Needs you show the live thumbnail; Done folds to one line. */
export const pageExpanded = (s: PageState): boolean => s === 'driving' || s === 'yours' || s === 'needs'
/** An Idle page has nothing to say in the chat: no card. Display only, the page and its tab stay; the card is back as soon as the state changes. */
export const pageShown = (s: PageState): boolean => s !== 'idle'

/**
 * What a page is doing. Control and approvals are per Bot today (Control in the relay, `PendingApproval` has no tab), so they land on the page the Bot last acted on
 * (`acted`); every other page of that Bot is Done (its run ended there) or Idle. PR 2.2 / 2.3 make these per tab.
 * `held` is already per page (the caller reads the tab's own hold), so Your turn does not need `acted`: a page the owner holds never reads Idle.
 */
export function pageState(i: { held: boolean; needs: boolean; working: boolean; done: boolean; acted: boolean; /** A handoff waits on this very tab. */ asked?: boolean }): PageState {
  if (i.held) return 'yours'
  if (i.asked) return 'needs'
  if (i.needs && i.acted) return 'needs'
  if (i.working && !i.held && i.acted) return 'driving'
  return i.done && !i.held && !i.working && !i.needs ? 'done' : 'idle'
}

/** The page the Bot last acted on: its relay tab id (`t<guest id>`) is the feed's `tabId`. True while either side does not know yet (a lone page counts). */
export const pageActed = (e: Pick<BotWebEntry, 'wc'>, feedTabId: string | undefined): boolean => e.wc === undefined || !feedTabId || `t${e.wc}` === feedTabId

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
