import { useBotWeb, type BotWebEntry } from './botWeb'
import { itemId, type StageItem } from './stage'

/** The live page card's state line. One per Bot page; see components of plugins/boathouse-browser/PageCard.tsx. */
export type PageState = 'driving' | 'yours' | 'needs' | 'done' | 'idle'
export const PAGE_STATE_LABEL: Record<PageState, string> = { driving: 'Driving', yours: 'Your turn', needs: 'Needs you', done: 'Done', idle: 'Idle' }
/** Driving, Your turn and Needs you show the live thumbnail; Done and Idle fold to one line. */
export const pageExpanded = (s: PageState): boolean => s === 'driving' || s === 'yours' || s === 'needs'

/**
 * What a page is doing. Control and approvals are per Bot today (Control in the relay, `PendingApproval` has no tab), so they land on the page the Bot last acted on
 * (`acted`); every other page of that Bot is Done (its run ended there) or Idle. PR 2.2 / 2.3 make these per tab.
 */
export function pageState(i: { held: boolean; needs: boolean; working: boolean; done: boolean; acted: boolean }): PageState {
  if (i.held && i.acted) return 'yours'
  if (i.needs && i.acted) return 'needs'
  if (i.working && !i.held && i.acted) return 'driving'
  return i.done && !i.held && !i.working && !i.needs ? 'done' : 'idle'
}

/** The page the Bot last acted on: its relay tab id (`t<guest id>`) is the feed's `tabId`. True while either side does not know yet (a lone page counts). */
export const pageActed = (e: Pick<BotWebEntry, 'wc'>, feedTabId: string | undefined): boolean => e.wc === undefined || !feedTabId || `t${e.wc}` === feedTabId

/** Pages the Bot has open. */
export const countPages = (entries: readonly Pick<BotWebEntry, 'agentId'>[], botId: string): number => entries.filter((e) => e.agentId === botId).length
/** HOOK for the top rail (PR 3): the "N pages" badge by Open. Not wired to any UI in the live-page-card PR. */
export const useBotPagesCount = (botId: string): number => countPages(useBotWeb().entries, botId)

/** The Stage item a page's Open should front. */
export const pageItemId = (e: Pick<BotWebEntry, 'key'>): StageItem['id'] => itemId('botweb', e.key)
