import { controlOf, type CodeControl, type CodeControlChanged, type CodeControlRefusal } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { liveRec, save } from './runner.js'
import { env, sessions, type Rec } from './store.js'

/** Who may drive a session. Pure rules plus the one place the holder changes; the tools and routes call these and nothing else writes `control`. */
export const ownerHolds = (s: Rec): boolean => controlOf(s).holder === 'owner'

/** Sessions a Bot can see and act on: the ones it started, and the ones handed to it. */
export const visibleTo = (ctx: Ctx, agentId: string): Rec[] => sessions(ctx).list().filter((s) => s.agentId === agentId || controlOf(s).botId === agentId)

/** Plain words for a Bot whose message, finish or stop must not reach a session the owner drives. No card. */
export function refusalFor(s: Rec): CodeControlRefusal | undefined {
  return ownerHolds(s) ? { error: `You are not driving "${s.title}": the owner took it over and is driving it from its tab, so it does not take messages, finish or stop from you. Say nothing to it. If the owner wants you to continue they will hand it back; use code take only when they ask for it (that asks them to approve).`, control: controlOf(s) } : undefined
}

/** The record to change: the live one when the session runs, so a later save does not overwrite it. */
const target = (ctx: Ctx, s: Rec): Rec => liveRec(ctx, s.id) ?? sessions(ctx).get(s.id) ?? s

function change(ctx: Ctx, r: Rec, next: CodeControl | undefined, by: CodeControlChanged['by'], persist = true): CodeControl {
  const previous = controlOf(r)
  if (next) r.control = next
  else delete r.control
  const control = controlOf(r)
  if (persist) save(ctx, r, true)
  if (control.holder !== previous.holder || control.botId !== previous.botId) {
    ctx.hub.publish('codecontrol', { sessionId: r.id, control, previous, by, state: r.state })
    ctx.audit.log('code_control', r.agentId, { sessionId: r.id, holder: control.holder, previous: previous.holder, by })
  }
  return control
}

/** The owner takes the session (no card: it is the owner's own machine). */
export function ownerTake(ctx: Ctx, s: Rec): CodeControl {
  const r = target(ctx, s)
  return ownerHolds(r) ? controlOf(r) : change(ctx, r, { holder: 'owner', since: env.now() }, 'owner')
}

/** The owner hands it to a Bot, by default the one that started it. */
export function ownerGive(ctx: Ctx, s: Rec, botId?: string): CodeControl {
  const to = botId ?? s.agentId
  if (!ctx.agents.get(to)) throw new HttpError(404, 'No such Bot')
  return change(ctx, target(ctx, s), { holder: 'bot', botId: to, since: env.now() }, 'owner')
}

/** A Bot takes it. When the owner holds it the loop asked for one takeover card first; the tool checks that again. */
export const botTake = (ctx: Ctx, s: Rec, botId: string): CodeControl => change(ctx, target(ctx, s), { holder: 'bot', botId, since: env.now() }, 'bot')

/** A Bot hands the session to the owner (no card: giving up control). */
export const botGive = (ctx: Ctx, s: Rec): CodeControl => change(ctx, target(ctx, s), { holder: 'owner', since: env.now() }, 'bot')

/** The hold ends with the session (stop or failure): the record goes back to the starting Bot. The caller saves. */
export function releaseOnEnd(ctx: Ctx, s: Rec): void {
  if (s.control) change(ctx, s, undefined, 'system', false)
}
