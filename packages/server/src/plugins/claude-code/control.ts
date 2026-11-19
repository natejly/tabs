import fs from 'node:fs'
import { controlOf, type CodeControl, type CodeControlChanged, type CodeControlRefusal } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { postInstead } from '../../errors.js'
import { HttpError } from '../../util.js'
import { liveRec, save } from './runner.js'
import { env, sessions, type Rec } from './store.js'

/** Who may drive a session. Pure rules plus the one place the holder changes; the tools and routes call these and nothing else writes `control`. */
export const ownerHolds = (s: Rec): boolean => controlOf(s).holder === 'owner'

/** Sessions a Bot can see and act on: the ones it started, and the ones handed to it. */
export const visibleTo = (ctx: Ctx, agentId: string): Rec[] => sessions(ctx).list().filter((s) => s.agentId === agentId || controlOf(s).botId === agentId)

/** True when this Bot is the holder. Legacy records: the Bot that started it. */
export const drives = (s: Rec, botId: string): boolean => { const c = controlOf(s); return c.holder === 'bot' && c.botId === botId }

/** Plain words for a Bot whose message, finish or stop must not reach a session it does not hold (the owner, or another Bot, drives it). No card. */
export function refusalFor(ctx: Ctx, s: Rec, botId: string): CodeControlRefusal | undefined {
  if (drives(s, botId)) return undefined
  const c = controlOf(s)
  const who = c.holder === 'owner' ? 'the owner took it over and is driving it from its tab' : `${ctx.agents.get(c.botId ?? '')?.name ?? 'another Bot'} drives it now`
  return { error: `You are not driving "${s.title}": ${who}, so it does not take messages, finish or stop from you. Say nothing to it. Use code take only if the owner asks you to (that asks them to approve).`, control: c }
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

/** The owner hands it to a Bot, by default the one that started it. A phone (`by: 'phone'`) may only hand it back to that Bot, or to one the owner already handed it to on the Mac. */
export function ownerGive(ctx: Ctx, s: Rec, botId?: string, by: 'owner' | 'phone' = 'owner'): CodeControl {
  const to = botId ?? s.agentId
  if (!ctx.agents.get(to)) throw new HttpError(404, 'No such Bot')
  const r = target(ctx, s)
  if (by === 'phone' && to !== r.agentId && !(r.handedTo ?? []).includes(to)) throw new HttpError(403, 'From a phone you can hand a session back only to the Bot that started it, or one you already gave it to on your Mac')
  if (by === 'owner' && to !== r.agentId) r.handedTo = [...new Set([...(r.handedTo ?? []), to])]
  return change(ctx, r, { holder: 'bot', botId: to, since: env.now() }, 'owner')
}

/** A Bot takes it. When the owner holds it the loop asked for one takeover card first; the tool checks that again. */
export const botTake = (ctx: Ctx, s: Rec, botId: string): CodeControl => change(ctx, target(ctx, s), { holder: 'bot', botId, since: env.now() }, 'bot')

/** A Bot hands the session to the owner (no card: giving up control). */
export const botGive = (ctx: Ctx, s: Rec): CodeControl => change(ctx, target(ctx, s), { holder: 'owner', since: env.now() }, 'bot')

/** Who drives a session started from another one. A switch keeps the holder; the owner's own fork is theirs to drive; a Bot's fork starts with the Bot. One place, so the control rules change here only. */
export function startHeld(src: Rec, fromOwner: boolean, keep: boolean): Partial<Rec> {
  if (keep) return src.control ? { control: src.control } : {}
  return fromOwner ? { control: { holder: 'owner', since: env.now() } } : {}
}

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
/** Worktrees a start has claimed but not yet stored: two starts racing for one folder cannot both pass. */
const reserved = new Set<string>()
export const reserve = (cwd: string): (() => void) => { const k = real(cwd); reserved.add(k); return () => void reserved.delete(k) }

/** The folder a start uses: what create() resolves (`new` = a fresh one, so undefined). */
export const startCwd = (repoPath: string, worktree: string | undefined, resume: string | undefined): string | undefined => { const w = worktree || (resume ? 'none' : 'new'); return w === 'new' ? undefined : w === 'none' ? repoPath : w }

/** Why a start on this folder or SDK session must be refused, in plain words, or undefined. Any second LIVE session on a folder is refused whoever holds it (use message); an ended one only when someone else holds it. */
export function clashOf(ctx: Ctx, botId: string, cwd: string | undefined, resumeId: string | undefined): string | undefined {
  const want = cwd ? real(cwd) : undefined
  if (want && reserved.has(want)) return 'another start on that worktree is in progress'
  const hit = sessions(ctx).list().find((s) => !s.discardedAt && ((want && real(s.cwd) === want) || (resumeId && s.sdkSessionId === resumeId)) && (s.live || s.state === 'queued' || !drives(s, botId)))
  if (!hit) return undefined
  const what = want && real(hit.cwd) === want ? 'that worktree' : 'that session'
  if (hit.live || hit.state === 'queued') return `${what} already has a running session "${hit.title}" (${hit.id}); use message to talk to it, never a second worker`
  return `${what} belongs to "${hit.title}" (${controlOf(hit).holder === 'owner' ? 'the owner is driving it' : 'another Bot drives it'}); ask the owner, a second worker there would collide`
}

/** The hold ends with the session (stop or failure): the record goes back to the starting Bot. A crash while the owner drove says so in the chat. The caller saves. */
export function releaseOnEnd(ctx: Ctx, s: Rec, how: 'stopped' | 'failed'): void {
  if (!s.control) return
  const was = s.control.holder
  change(ctx, s, undefined, 'system', false)
  if (was === 'owner' && how === 'failed') try { postInstead(ctx, s.agentId, `"${s.title.slice(0, 120)}" failed while you were driving it, so control went back to ${ctx.agents.get(s.agentId)?.name ?? 'its Bot'}.`) } catch { /* no chat (tests, boot) */ }
}
