import { CODE_NOTE_TITLE_MAX, codeNoteAllowed, codeNotifyHow, codeNotifyMode, codeNoteText, type CodeNote, type CodeNoteAsk, type CodeNoteKind } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { clean } from '../../inbox.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import { ntfyNotifier } from '../notify/push.js'
import { wakeBots } from './botwake.js'
import { ownerActive } from './ownership.js'
import { runningTasks } from './sdkmsgs.js'
import { flagUnread } from './unread.js'
import { originOf, sessions, type Rec } from './store.js'

/** Settings → Coding → Notifications: `all` (default), `needs` (only when it waits on the owner) or `off`. Owner-only like every plugin setting. */
export const notifyMode = (ctx: Ctx) => codeNotifyMode(ctx.settings.pluginSetting('claude-code', 'notify'))

/** Test seam: how long a state must hold before it is announced. A flicker (running -> ready -> running) inside it says nothing. */
export const tune = { ms: 1500, /** Notes of one kind for one session are at least this far apart: a worker that asks over and over, or flaps between states, cannot flood the owner's banners and phone (20 pushes an hour is all the budget there is). */ gapMs: 10_000, /** Files sent within this window are one note. */ mediaMs: 1500 }

interface State { key: string; kind: CodeNoteKind; ask?: CodeNoteAsk; approvalId?: string }
/** The state worth a note, or undefined (running, stopped, done without a merge). `key` changes exactly when there is something new to say. */
export function stateOf(s: Rec): State | undefined {
  if (s.result?.pr?.state === 'merged' && !s.live) return { key: 'merged', kind: 'merged' }
  const w = s.waiting
  // An owner-opened session (or a Bot's the owner has sent input to in the last 10 minutes: `ownerActive`, which keeps it open between turns) stays live between turns (phase says running until its idle close 30 min later): a finished turn is its idle state, keyed on the turn count so the idle close itself is silent.
  // Background tasks still running: the turn that ended is not the finish (the follow-up turn is).
  if ((originOf(s) === 'user' || ownerActive(s)) && s.live && s.state === 'idle' && s.phase === 'running' && !runningTasks(s).length) return s.error ? { key: `failed:${s.turns}`, kind: 'failed' } : { key: `finished:${s.turns}`, kind: 'finished' } // a turn that ended in an error is a failure, not a finish
  switch (s.phase) {
    case 'needs_you': {
      if (w?.kind === 'resume') return undefined // a restart cut it off: the resume card is there, and a restart announces nothing
      const ask: CodeNoteAsk | undefined = w?.kind === 'approval' ? (w.toolName === 'ExitPlanMode' ? 'plan' : 'approval') : w?.kind === 'question' ? 'question' : undefined
      return { key: `needs:${w?.approvalId ?? w?.entryId ?? w?.key ?? ''}`, kind: 'needs', ...(ask ? { ask } : {}), ...((ask === 'approval' || ask === 'plan') && w?.approvalId ? { approvalId: w.approvalId } : {}) }
    }
    case 'ready': case 'no_changes': return { key: `finished:${s.turns}`, kind: 'finished' }
    case 'failed': return { key: `failed:${s.endedAt ?? s.turns}`, kind: 'failed' }
    default: return undefined
  }
}

interface Track { base: string | null; /** One pending announcement per kind (or 'none': the state went quiet), so a held ask never blocks a failure. */ timers: Map<string, NodeJS.Timeout>; sent: Map<CodeNoteKind, number> }
const tracks = new CtxWeakMap<Map<string, Track>>()

/**
 * Called on every save of a session. Announces a change of state once: the first sight of a session only records its state (a restart replays old ones),
 * and the announcement waits `tune.ms` and re-reads the record, so a state that flips back says nothing and a burst of saves says one thing.
 * Never throws.
 */
export function noteChange(ctx: Ctx, s: Rec): void {
  try {
    const m = tracks.get(ctx) ?? (tracks.set(ctx, new Map()), tracks.get(ctx)!)
    const st = stateOf(s)
    const key = st?.key ?? null
    const slot = st?.kind ?? 'none'
    const t = m.get(s.id)
    if (!t) {
      // First sight only records. The one exception: a merge the PR poll has just verified (it follows a finish, which this process never saw if it restarted since).
      const fresh = key === 'merged' && Date.now() - (s.result?.pr?.verifiedAt ?? 0) < 60_000
      m.set(s.id, { base: fresh ? 'seen' : key, timers: new Map(), sent: new Map() })
      if (!fresh) return
    }
    const t2 = m.get(s.id)!
    if (key === t2.base) { for (const h of t2.timers.values()) clearTimeout(h); t2.timers.clear(); return }
    if (t2.timers.has(slot)) return
    const fire = (): void => {
      t2.timers.delete(slot)
      try {
        const cur = sessions(ctx).get(s.id)
        if (!cur) return void m.delete(s.id)
        const want = stateOf(cur)
        if ((want?.key ?? null) === t2.base) return
        if ((want?.kind ?? 'none') !== slot) return // it moved on to another kind, which has its own timer
        if (!want) return void (t2.base = null)
        const wait = tune.gapMs - (Date.now() - (t2.sent.get(want.kind) ?? -Infinity))
        if (wait > 0) { const h = setTimeout(fire, wait + 5); h.unref(); t2.timers.set(slot, h); return } // too soon after the last one of its kind: try again when the gap is over, if it still stands
        t2.base = want.key
        t2.sent.set(want.kind, Date.now())
        if (want.kind === 'needs' && !(want.ask === 'question' || want.approvalId)) wakeBots(ctx, cur, 'needs', want.ask) // only an ask with no card of its own (a terminal prompt) needs the Bot to relay it; a question, approval or plan is on its card (ends are woken from runner deliver)
        if (want.kind === 'finished' || want.kind === 'failed' || want.kind === 'needs') flagUnread(ctx, cur.id) // the sidebar's unread dot, whatever the notify mode says
        announce(ctx, cur, want)
      } catch { /* a notification must never break a session */ }
    }
    const h = setTimeout(fire, tune.ms)
    h.unref()
    t2.timers.set(slot, h)
  } catch { /* same */ }
}

/** The note: fixed words and the session's own title, cleaned. Never the worker's message, a command, a tool name or an error text. */
export const noteFor = (s: Rec, want: Pick<State, 'kind' | 'ask' | 'approvalId'>): CodeNote => {
  const title = clean(redactSecrets(s.title ?? ''), CODE_NOTE_TITLE_MAX)
  return { sessionId: s.id, agentId: s.agentId, kind: want.kind, ...(want.ask ? { ask: want.ask } : {}), ...(want.approvalId ? { approvalId: want.approvalId } : {}), title, text: codeNoteText(want.kind, want.ask, title) }
}

const PHONE: Record<CodeNoteKind, string> = { needs: 'A coding session needs you', finished: 'A coding session finished', failed: 'A coding session failed', merged: 'A pull request was merged', offline: 'A coding session is waiting for its computer', restarting: 'A coding session is restarting', media: 'A coding session sent you something' }

function announce(ctx: Ctx, s: Rec, want: State): void {
  if (!codeNoteAllowed(notifyMode(ctx), want.kind)) return
  const note = { ...noteFor(s, want), how: codeNotifyHow(ctx.settings.pluginSetting('claude-code', 'notifyHow')), ...(ctx.settings.pluginSetting('claude-code', 'notifyToast') === true ? { toast: true } : {}) }
  ctx.hub.publish('codenote', note) // the desktop shows the banner; a viewer of that very tab hears nothing (decided there, where focus is known)
  // Phone: an approval or plan already has its own push, so does a question (prompts.ts), a Bot-started session's failure (runner pushEnded), and a finished turn is never pushed (the owner is usually at the Mac driving it). The rest would reach nobody.
  // ntfy topics are public: no title and no session name, only the state.
  const covered = want.kind === 'restarting' || (want.kind === 'needs' && (want.ask === 'approval' || want.ask === 'plan' || want.ask === 'question')) || want.kind === 'finished' || (want.kind === 'failed' && originOf(s) === 'agent')
  if (!covered) void Promise.resolve(ntfyNotifier.push(ctx, s.agentId, { message: PHONE[want.kind], click: `boathouse://chat/${s.agentId}`, ...(want.kind === 'needs' ? { evenQuiet: true } : {}) })).catch(() => {})
}

/** The one announcement of a problem (offline wait, restart): the caller (notice.ts) decides it is new; the desktop keeps one banner per session and replaces it. Same mode gate and the same fixed words as every note. */
export function announceProblem(ctx: Ctx, s: Rec, kind: 'offline' | 'restarting'): void {
  try { announce(ctx, s, { key: `${kind}:${s.id}`, kind }) } catch { /* a notification must never break a session */ }
}

const mediaPending = new CtxWeakMap<Map<string, { h: NodeJS.Timeout; parts: string[] }>>()
/** The agent sent the owner files (sendmedia.ts): one note per burst ("<session> sent 2 images"), in the same banner and mode gate as every note. `what` is the server's own words, never the file names. */
export function announceMedia(ctx: Ctx, s: Rec, what: string): void {
  try {
    const m = mediaPending.get(ctx) ?? (mediaPending.set(ctx, new Map()), mediaPending.get(ctx)!)
    const cur = m.get(s.id)
    if (cur) { cur.parts.push(what); return }
    const slot = { parts: [what], h: setTimeout(() => {
      m.delete(s.id)
      try {
        const fresh = sessions(ctx).get(s.id) ?? s
        if (!codeNoteAllowed(notifyMode(ctx), 'media')) return
        const title = clean(redactSecrets(fresh.title ?? ''), CODE_NOTE_TITLE_MAX)
        const note: CodeNote = { sessionId: fresh.id, agentId: fresh.agentId, kind: 'media', title, text: `${title || 'A coding session'} sent ${slot.parts.join(' and ')}` }
        ctx.hub.publish('codenote', note)
        void Promise.resolve(ntfyNotifier.push(ctx, fresh.agentId, { message: PHONE.media, click: `boathouse://chat/${fresh.agentId}` })).catch(() => {})
      } catch { /* a notification must never break a session */ }
    }, tune.mediaMs) }
    slot.h.unref()
    m.set(s.id, slot)
  } catch { /* same */ }
}
