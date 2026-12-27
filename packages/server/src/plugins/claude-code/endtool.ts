import { codeBotsOf, type CodeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { ownerActive } from './ownership.js'
import { endOnPeer, endSession, wasOf, type Was } from './endsession.js'
import { pickSession } from './intent.js'
import { peerSessions } from './peers.js'
import { liveRec } from './runner.js'
import { originOf, sessions, type Rec } from './store.js'

/** One session an end call means. `gated`: ending it needs the owner's approval card (it is not this Bot's own, or the owner is typing in it). */
export interface EndTarget { s: Rec; was: Was; gated: boolean; /** Who it belongs to: this Bot's own (or joined), the owner's, another Bot's, or a linked server's. */ whose: 'own' | 'owner' | 'bot' | 'peer'; bot?: string }

const ALL_IDLE = /^\s*all(\s+(of\s+)?(my|the|your))?\s+idle(\s+(coding\s+)?sessions?)?\s*$/i
/** The words one end call carries: `session` (a string, or a list) and `sessions` (a list). */
export function endWords(i: Record<string, unknown>): string[] {
  const raw = [i.session, i.sessions].flatMap((v) => (Array.isArray(v) ? v : [v]))
  return raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()).slice(0, 20)
}

const classify = (ctx: Ctx, botId: string, s: Rec): EndTarget => {
  const was = wasOf(ctx, liveRec(ctx, s.id) ?? s)
  if (s.peer) return { s, was, gated: true, whose: 'peer' }
  if (codeBotsOf(s).includes(botId)) return { s, was, gated: ownerActive(liveRec(ctx, s.id) ?? s), whose: 'own' } // its own, or one it joined: the owner's typing in the last 10 minutes still asks
  return originOf(s) === 'user' ? { s, was, gated: true, whose: 'owner' } : { s, was, gated: true, whose: 'bot', bot: ctx.agents.get(s.agentId)?.name ?? 'another Bot' } // never another Bot's without the owner's card
}

/**
 * The sessions an end call means, or a plain question for the owner. No words: the one running (or sleeping) session of this Bot. Words: any session on this server (an owner's or another Bot's gets the card) or a linked server.
 * "all idle": this Bot's own idle and sleeping sessions, never another's, never one mid-turn or waiting on the owner (those are listed as skipped). One that just finished is left alone too: it closes by itself in a moment, and ending it first would drop its report.
 */
export async function endTargets(ctx: Ctx, botId: string, i: Record<string, unknown>): Promise<{ targets: EndTarget[]; skipped: string[] } | { ask: string }> {
  const words = endWords(i)
  if (words.length === 1 && ALL_IDLE.test(words[0]!)) {
    const mine = sessions(ctx).list().filter((s) => !s.discardedAt && codeBotsOf(s).includes(botId)).map((s) => classify(ctx, botId, s))
    const targets = mine.filter((t) => t.was === 'idle' || t.was === 'sleeping')
    const skipped = mine.filter((t) => t.was === 'running' || t.was === 'waiting').map((t) => `"${t.s.title}" is ${t.was === 'running' ? 'in the middle of a turn' : 'waiting on the owner'}`)
    return targets.length ? { targets, skipped } : { ask: `None of your sessions is idle.${skipped.length ? ` Skipped: ${skipped.join('; ')}.` : ''}` }
  }
  const out = new Map<string, EndTarget>()
  if (!words.length) {
    const r = pickSession(ctx, botId, undefined, { live: true, sleeping: true })
    if ('ask' in r) return { ask: r.ask }
    out.set(r.s.id, classify(ctx, botId, r.s))
  } else {
    const peers = await peerSessions(ctx).catch((): CodeSession[] => [])
    const pool = [...sessions(ctx).list(), ...(peers as Rec[])]
    for (const w of words) {
      const r = pickSession(ctx, botId, w, { sleeping: true, pool })
      if ('ask' in r) return { ask: r.ask }
      out.set(r.s.id, classify(ctx, botId, r.s))
    }
  }
  return { targets: [...out.values()], skipped: [] }
}

/** The card's question, "End <title>?" (several: one question naming each; others' sessions say whose they are). */
export function endQuestion(ts: EndTarget[]): string {
  const name = (t: EndTarget): string => `"${t.s.title}"${t.whose === 'bot' ? ` (started by ${t.bot})` : t.whose === 'peer' ? ` (on ${t.s.peer?.label ?? 'another computer'})` : ''}`
  return ts.length === 1 ? `End ${name(ts[0]!)}?` : `End ${ts.length} sessions: ${ts.map(name).join(', ')}?`
}

const KEPT = 'History is kept: the worktree, commits and transcript stay, and it moves to history.'
const wasText: Record<Was, string> = { running: 'was mid-turn, the turn was cut', waiting: 'was waiting on an answer', idle: 'was idle', finished: 'its turn was already over, nothing was cut', sleeping: 'was asleep, not woken', ended: 'was already ended' }

/** End the targets (`approved`: the owner's card was answered, proven by the loop, never a flag). Every one is reported; a gated one without the card is not ended. */
export async function runEnd(ctx: Ctx, bot: { id: string; name: string }, found: { targets: EndTarget[]; skipped: string[] }, approved: boolean): Promise<string> {
  const lines: string[] = []
  let ended = 0
  for (const t of found.targets) {
    const title = `"${t.s.title}"`
    if (t.was === 'ended') { lines.push(`${title} was already ended; nothing to do.`); continue }
    if (t.gated && !approved) { lines.push(`Not ended: ${title} ${t.whose === 'own' ? 'has the owner typing in it (input in the last 10 minutes)' : t.whose === 'bot' ? `was started by ${t.bot}` : t.whose === 'peer' ? `runs on ${t.s.peer?.label ?? 'another computer'}` : 'was started by the owner'}, so ending it needs their approval card. Ask again to raise it.`); continue }
    try {
      if (t.s.peer) await endOnPeer(ctx, t.s.peer.id, t.s.id, { by: 'bot', agentId: bot.id, name: bot.name })
      else await endSession(ctx, t.s.id, { by: 'bot', agentId: bot.id, name: bot.name })
      ended++
      lines.push(`Ended ${title} (${wasText[t.was]})${t.s.peer ? ` on ${t.s.peer.label}` : ''}.`)
    } catch (e) { lines.push(`Not ended: ${title}: ${errMsg(e)}`) }
  }
  for (const k of found.skipped) lines.push(`Skipped: ${k}.`)
  const head = found.targets.length === 1 && !found.skipped.length ? '' : `Ended ${ended} of ${found.targets.length}. `
  return `${head}${lines.join(' ')}${ended ? ` ${KEPT}` : ''}`.trim()
}
