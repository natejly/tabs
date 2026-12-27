import { codeBotsOf, engineLabel, type CodeNoteAsk, type Crew } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { ownerStop } from './savehooks.js'
import { isMachineOfflineText } from '../../bridge.js'
import { wakeAt, wakeFailed } from '../../errors.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import { uid } from '../../util.js'
import { measuredLine, prLine } from './facts.js'
import { machineLabel } from './machines.js'
import { ownerActive } from './ownership.js'
import { originOf, repoLabel, sessions, type Rec } from './store.js'

/** How a Bot-started coding session left the Bot's hands. */
export type WakeKind = 'finished' | 'failed' | 'stopped' | 'needs'

const SUMMARY_MAX = 600
const sent = new CtxWeakMap<Map<string, string>>()

/** Who is woken: exactly the Bots that take part (the same list that decides who can see and message it), so a Bot the owner removed, or a home Bot that never joined a fork, hears nothing. A helper wakes no Bot. An owner-started session has none until a Bot joins. */
const botsOf = (s: Rec, kind?: WakeKind): string[] => (s.delegatedBy ? [] : originOf(s) === 'agent' || kind === 'finished' ? codeBotsOf(s) : s.bots ?? []) // a finish always reaches the home Bot: it says it in words (no raw line is posted)

const flat = (x: string, n: number): string => { const t = x.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }

const ASKING: Record<string, string> = { approval: 'is asking the owner to approve a step', plan: 'has a plan waiting for the owner to approve', question: 'is asking the owner a question' }
const ADVICE: Record<WakeKind, string> = {
  finished: 'Tell the owner in one or two plain sentences what the session found or did and what is left, with the PR link if there is one. Plain words only: no session ids, repo or branch names, and do not paste the report (the result card has it). To follow up on this work: code {action: "message", session: "<id>"}.',
  failed: 'Tell the owner in plain words that it failed and why, and offer to try again. Do not restart it on your own: code {action: "message", session: "<id>"} continues it once the owner agrees.',
  stopped: 'The owner stopped it. Acknowledge in one short line; do not restart it.',
  needs: 'It cannot go on until the owner answers. Relay what it is asking in plain words and wait for the owner to reply; do not answer, approve or choose for them. Once the owner answers, pass it on with code {action: "message", session: "<id>"} (an approval card is answered by the owner on the card).',
}

/** The Bot's wake message: server-measured facts first, then the worker's own words quoted and labelled as its claim. */
export function wakeText(ctx: Ctx, s: Rec, kind: WakeKind, ask?: CodeNoteAsk): string {
  const r = s.result
  const branch = s.branch ?? r?.branch
  const word = kind === 'needs' ? `${ASKING[ask ?? ''] ?? 'is waiting on the owner'}` : kind
  const msg = kind === 'needs' ? s.waiting?.title : r?.message ?? s.lastText
  const claim = msg?.trim() ? flat(redactSecrets(msg), SUMMARY_MAX) : undefined
  const lines = [
    `[Coding session "${flat(s.title, 120)}" (${engineLabel(s)}) ${word}]`,
    `session: ${s.id}`,
    `where: ${repoLabel(ctx, s)}${branch && !s.scratch ? ` · ${branch}` : ''}${s.remote ? ` on ${machineLabel(ctx, s.machineId)}` : ''}`,
    ...(kind === 'failed' && s.error ? [`reason: ${flat(redactSecrets(s.error), 300)}`] : []),
    ...(kind === 'needs' ? [] : [measuredLine(r), ...[prLine(r)].filter((x): x is string => !!x)]),
    ...(claim ? [kind === 'needs' ? "--- what it asks (the worker's words, not checked) ---" : "--- the worker's last message (its claim, not checked) ---", claim.replace(/^/gm, '> ')] : []),
    '',
    ADVICE[kind].replace('<id>', s.id),
  ]
  return lines.join('\n')
}

/**
 * Tell the Bot(s) that delegated a coding session how it ended or that it waits on the owner, as an ordinary task wake (the same initiator,
 * hidden Bot-first turn and taint as a finished background job), so every engine the runner drives gets it. Once per state: a repeat of the
 * same state (the turn end and the idle close both report) is dropped. Returns the Bots told. Never throws.
 */
export function wakeBots(ctx: Ctx, s: Rec, kind: WakeKind, ask?: CodeNoteAsk): string[] {
  try {
    if (ownerActive(s) && (kind === 'finished' || kind === 'needs')) return [] // the owner is in the session and sees it
    if (kind === 'failed' && s.remote && s.notice?.kind === 'offline') return [] // it waits for its computer (it is not a failure): nothing to wake about
    // One wake per outage of a computer: the same session failing against the same offline machine again says nothing new.
    const away = kind === 'failed' && s.remote && isMachineOfflineText(s.error ?? '')
    const key = away ? `failed:offline:${s.machineId}` : `${kind}:${ask ?? ''}:${s.turns}:${s.waiting?.approvalId ?? s.waiting?.entryId ?? ''}:${(s.error ?? '').slice(0, 80)}`
    const seen = sent.get(ctx) ?? (sent.set(ctx, new Map()), sent.get(ctx)!)
    const bots = botsOf(s, kind).filter((b) => ctx.agents.get(b))
    if (!bots.length || seen.get(s.id) === key) return bots // already told about this state
    seen.set(s.id, key)
    return sendWake(ctx, s, bots, wakeText(ctx, s, kind, ask), `Coding session "${flat(s.title, 80)}" ${kind === 'needs' ? 'needs the owner' : kind}`, kind !== 'needs')
  } catch { return [] }
}

/** One hidden Bot-first task wake per Bot, back to where the work was asked for (a crew thread or mission step). `ended` = it reports that the session ended, not news about it (an ask, its pull request). Returns the Bots. */
export function sendWake(ctx: Ctx, s: Rec, bots: string[], text: string, why: string, ended = false): string[] {
  for (const b of bots) {
    const from = s.parent?.agentId === b ? s.parent.sessionId : undefined
    const crew = from ? ctx.store<Crew>('crews').list().find((c) => c.threadSessionId === from) : undefined
    void ctx.loop.sendPrompt({ agentId: crew?.id ?? b, messageId: uid(), text: crew ? `@${ctx.agents.get(b)!.name} ${text}` : text, initiator: 'task', ...(ended ? { reportsWork: true } : {}), why, ...(crew ? {} : wakeAt(ctx, b, from)), hidden: true, plain: true, inheritSources: ['claude-code', ...(s.taintSources ?? [])] }).catch((e) => wakeFailed(ctx, b, `Coding session "${s.title}"`, e))
  }
  return bots
}
/** The Bots a session's wake reaches (see botsOf), for other wakes of the same session. */
export const wakeTargets = (ctx: Ctx, s: Rec): string[] => botsOf(s, 'finished').filter((b) => ctx.agents.get(b))

/** The owner pressed Stop on the session (its tab or the phone card), after `stop` has run: the Bot reports it. Internal stops (finish, hand-off, delete) call `stop` alone. */
export function stoppedByOwner(ctx: Ctx, id: string): void {
  const s = sessions(ctx).get(id)
  if (s) wakeBots(ctx, s, 'stopped')
  void ownerStop.helpers?.(ctx, id).catch(() => {})
}
export { ownerStop } from './savehooks.js'
