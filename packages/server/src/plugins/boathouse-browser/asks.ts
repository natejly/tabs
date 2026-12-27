import type { BrowserAsk } from '@boathouse/protocol'
import { registrableDomain } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import type { TurnState } from '../../tools/types.js'
import { redactSecrets } from '../../redact.js'
import { uid } from '../../util.js'
import { cancelHandoff, controlFor, handBack, tabKey } from './control.js'

/**
 * What a waiting handoff asks of the owner, and their two answers: "I'm done" and Skip. Every answer names a tab (and, from a card, the ask's id),
 * so a second press or a press after the Bot has moved on finds nothing and does nothing.
 */
export interface Ask extends BrowserAsk { reason: string; skipped?: true }

const open = new CtxWeakMap<Map<string, Map<string, Ask>>>()
const openOf = (ctx: Ctx, agentId: string): Map<string, Ask> => {
  const all = open.get(ctx) ?? open.set(ctx, new Map()).get(ctx)!
  return all.get(agentId) ?? all.set(agentId, new Map()).get(agentId)!
}

/** One short line: what is needed and where. `why` is the Bot's own words, only for a need with no fixed wording. */
export function askLine(reason: string, site: string, why?: unknown): string {
  if (reason === 'login') return `Sign in to ${site}`
  if (reason === 'captcha') return `Answer the bot check on ${site}`
  if (reason === '2fa') return `Enter the verification code for ${site}`
  const said = typeof why === 'string' ? redactSecrets(why).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().replace(/[.!]+$/, '').slice(0, 80) : ''
  return said ? `${said} (${site})` : `Help with a step on ${site}`
}

export function openAsk(ctx: Ctx, agentId: string, tab: string, reason: string, site: string, why?: unknown): Ask {
  const ask: Ask = { id: uid(), tab, reason, site, line: askLine(reason, site, why) }
  openOf(ctx, agentId).set(tab, ask)
  return ask
}
export const closeAsk = (ctx: Ctx, agentId: string, ask: Ask): void => { const m = openOf(ctx, agentId); if (m.get(ask.tab) === ask) m.delete(ask.tab) }
export const asksOf = (ctx: Ctx, agentId: string): BrowserAsk[] => [...openOf(ctx, agentId).values()].map(({ id, tab, site, line, login }) => ({ id, tab, site, line, ...(login ? { login } : {}) }))

/** The open asks an answer is meant for: one by id, else every one (the inbox card does not know the tab). */
const picked = (ctx: Ctx, agentId: string, askId?: string): Ask[] => [...openOf(ctx, agentId).values()].filter((a) => !askId || a.id === askId)

/** "I'm done": hands the page back with a note, so the Bot acts at once instead of waiting out the hand-back grace. */
export function doneAsk(ctx: Ctx, agentId: string, askId?: string): boolean {
  const hit = picked(ctx, agentId, askId)
  for (const a of hit) handBack(ctx, agentId, "I'm done.", a.tab)
  return hit.length > 0
}

export function skipAsk(ctx: Ctx, agentId: string, askId?: string): boolean {
  const c = controlFor(ctx)
  let any = false
  for (const a of picked(ctx, agentId, askId)) {
    if (a.skipped) continue
    a.skipped = true
    const k = tabKey(agentId, a.tab), took = c.active(k)
    any = cancelHandoff(ctx, agentId, a.tab) || any
    if (took) { c.start(k); c.stop(k, 'Skipped') } // "go on another way" must not sit out the hand-back grace
  }
  return any
}

/** What the owner skipped this turn: the Bot may not ask for the same thing again until the next one. */
const skips = new WeakMap<TurnState, Set<string>>()
const skipKey = (reason: string, site: string) => `${reason}:${registrableDomain(site)}`
export const noteSkip = (turn: TurnState, ask: Pick<Ask, 'reason' | 'site'>): void => void (skips.get(turn) ?? skips.set(turn, new Set()).get(turn)!).add(skipKey(ask.reason, ask.site))
export const wasSkipped = (turn: TurnState | undefined, reason: string, site: string): boolean => !!turn && !!skips.get(turn)?.has(skipKey(reason, site))
export const skippedText = (what: string): string => `The owner skipped this: ${what}. Do not ask them for it again this turn. Go on another way without it, or say plainly what you could not do.`
