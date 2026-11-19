import { CODE_NOTE_TITLE_MAX, codeNoteAllowed, codeNotifyMode, codeNoteText, engineLabel, type CodeNote, type CodeNoteAsk, type CodeNoteKind } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { clean } from '../../inbox.js'
import { redactSecrets } from '../../redact.js'
import { ntfyNotifier } from '../notify/push.js'
import { originOf, sessions, type Rec } from './store.js'

/** Settings → Coding → Notifications: `all` (default), `needs` (only when it waits on the owner) or `off`. Owner-only like every plugin setting. */
export const notifyMode = (ctx: Ctx) => codeNotifyMode(ctx.settings.pluginSetting('claude-code', 'notify'))

/** Test seam: how long a state must hold before it is announced. A flicker (running -> ready -> running) inside it says nothing. */
export const tune = { ms: 1500, /** Notes of one kind for one session are at least this far apart: a worker that asks over and over, or flaps between states, cannot flood the owner's banners and phone (20 pushes an hour is all the budget there is). */ gapMs: 10_000 }

interface State { key: string; kind: CodeNoteKind; ask?: CodeNoteAsk; approvalId?: string }
/** The state worth a note, or undefined (running, stopped, done without a merge). `key` changes exactly when there is something new to say. */
export function stateOf(s: Rec): State | undefined {
  if (s.result?.pr?.state === 'merged' && !s.live) return { key: 'merged', kind: 'merged' }
  const w = s.waiting
  switch (s.phase) {
    case 'needs_you': {
      const k = w?.kind as string | undefined
      const ask = k === 'approval' || k === 'question' || k === 'plan' || k === 'resume' ? k : undefined
      return { key: `needs:${w?.approvalId ?? w?.entryId ?? w?.key ?? ''}`, kind: 'needs', ...(ask ? { ask } : {}), ...(ask === 'approval' && w?.approvalId ? { approvalId: w.approvalId } : {}) }
    }
    case 'ready': case 'no_changes': return { key: `finished:${s.turns}`, kind: 'finished' }
    case 'failed': return { key: `failed:${s.endedAt ?? s.turns}`, kind: 'failed' }
    default: return undefined
  }
}

interface Track { base: string | null; timer?: NodeJS.Timeout; sent: Map<CodeNoteKind, number> }
const tracks = new WeakMap<Ctx, Map<string, Track>>()

/**
 * Called on every save of a session. Announces a change of state once: the first sight of a session only records its state (a restart replays old ones),
 * and the announcement waits `tune.ms` and re-reads the record, so a state that flips back says nothing and a burst of saves says one thing.
 * Never throws.
 */
export function noteChange(ctx: Ctx, s: Rec): void {
  try {
    const m = tracks.get(ctx) ?? (tracks.set(ctx, new Map()), tracks.get(ctx)!)
    const key = stateOf(s)?.key ?? null
    const t = m.get(s.id)
    if (!t) return void m.set(s.id, { base: key, sent: new Map() })
    if (key === t.base) { clearTimeout(t.timer); t.timer = undefined; return }
    if (t.timer) return
    t.timer = setTimeout(() => {
      t.timer = undefined
      try {
        const cur = sessions(ctx).get(s.id)
        if (!cur) return void m.delete(s.id)
        const want = stateOf(cur)
        if ((want?.key ?? null) === t.base) return
        t.base = want?.key ?? null
        if (!want) return
        const now = Date.now()
        if (now - (t.sent.get(want.kind) ?? -Infinity) < tune.gapMs) return // too soon after the last one of its kind: the card in the chat and tab already shows it
        t.sent.set(want.kind, now)
        announce(ctx, cur, want)
      } catch { /* a notification must never break a session */ }
    }, tune.ms)
    t.timer.unref()
  } catch { /* same */ }
}

/** The note: fixed words and the session's own title, cleaned. Never the worker's message, a command, a tool name or an error text. */
export const noteFor = (s: Rec, want: Pick<State, 'kind' | 'ask' | 'approvalId'>): CodeNote => {
  const title = clean(redactSecrets(s.title ?? ''), CODE_NOTE_TITLE_MAX)
  return { sessionId: s.id, agentId: s.agentId, kind: want.kind, ...(want.ask ? { ask: want.ask } : {}), ...(want.approvalId ? { approvalId: want.approvalId } : {}), title, text: codeNoteText(want.kind, want.ask, title) }
}

function announce(ctx: Ctx, s: Rec, want: State): void {
  if (!codeNoteAllowed(notifyMode(ctx), want.kind)) return
  const note = noteFor(s, want)
  ctx.hub.publish('codenote', note) // the desktop shows the banner or toast; a viewer of that very tab hears nothing (decided there, where focus is known)
  // Phone: an approval already has its own push, and a Bot-started session's end its own (runner pushEnded). The rest would reach nobody.
  const covered = (want.kind === 'needs' && want.ask === 'approval') || ((want.kind === 'finished' || want.kind === 'failed') && originOf(s) === 'agent')
  if (!covered) void Promise.resolve(ntfyNotifier.push(ctx, s.agentId, { title: engineLabel(s), message: note.text, click: `boathouse://chat/${s.agentId}` })).catch(() => {})
}
