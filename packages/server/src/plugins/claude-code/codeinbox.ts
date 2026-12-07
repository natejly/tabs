import type { InboxPublish } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { clean } from '../../inbox.js'
import { redactSecrets } from '../../redact.js'
import { plainFacts } from './facts.js'
import { repoLabel, sessions, type Rec } from './store.js'

/** The one Inbox item (`code:<sessionId>`) a task has while it waits on the owner; undefined when it does not. Titles lead with the card's state word (the desktop's PHASE_VOCAB), so a phone reads the same vocabulary. */
export function itemOf(ctx: Ctx, s: Rec): InboxPublish | undefined {
  const phase = s.phase
  if (phase !== 'needs_you' && phase !== 'ready' && phase !== 'failed') return undefined
  // An approval is answered on the session card and is a pending approval entry of its own (unread, push): no second message. It does not check `gate.isPending`: the gate registers its waiter after `onAsk`, so the first save would still post one. Terminal prompts and post-restart cards have no approval and keep theirs.
  if (phase === 'needs_you' && ((s.waiting?.kind === 'approval' && s.waiting.approvalId) || (s.waiting?.kind === 'question' && s.waiting.entryId))) return undefined // a question has its own card too (prompts.ts askQuestions)
  const r = s.result
  if (phase === 'ready' && !r) return undefined // not measured yet: 'ready' is a guess, and the same save that measures it posts the card (a no-change run would otherwise say Ready for review, then retract it)
  const where = `${repoLabel(ctx, s)}${s.branch && !s.scratch ? ` · ${s.branch}` : ''}`
  const base = { id: `code:${s.id}`, row: (phase === 'failed' ? 'bad' : phase === 'ready' ? 'ok' : 'wait') as 'bad' | 'ok' | 'wait', pluginId: 'claude-code', agentId: s.agentId, actionable: true, quiet: true, href: `chat/${s.agentId}${s.cardId ? `?entry=${s.cardId}` : ''}`, revision: phase }
  if (phase === 'needs_you') return { ...base, kind: 'question', title: `Needs you: ${s.title}`, summary: `${where}. ${s.waiting?.kind === 'resume' ? 'It was cut off by a restart: Resume continues it.' : s.waiting?.title ?? s.step ?? 'It is waiting for your answer.'}` }
  if (phase === 'failed') return { ...base, kind: 'result', title: `Failed: ${s.title}`, summary: `${where}. ${s.error ?? 'It failed.'}` }
  const review = r?.pr ? `PR ${r.pr.url} (${r.pr.state}${r.pr.draft ? ', draft' : ''})` : r?.reviewOn === 'branch' ? 'Pushed, no pull request' : 'Not pushed: the work is local only'
  return { ...base, kind: 'result', title: `Ready for review: ${s.title}`, summary: `${where}. ${review}. ${plainFacts(r)}`, ...(r?.pr ? { actions: [{ id: 'pr', label: 'Open pull request', style: 'primary' as const, url: r.pr.url }] } : {}) }
}

/** What a closed card says, by where the session went next ("Resolved" under a card whose session is still waiting or running read as a lie). */
const CLOSED: Record<string, string> = { running: 'Resumed', needs_you: 'Waiting on you below', stopped: 'Stopped', done: 'Done', no_changes: 'Finished without changes' }

/** Publish, update or retract the task's item to match its phase. Idempotent; a no-op when nothing changed. Never throws. */
export function syncInbox(ctx: Ctx, s: Rec): void {
  try {
    const want = itemOf(ctx, s)
    const have = ctx.inbox.get(`code:${s.id}`)
    if (!want) return have ? ctx.inbox.retract(`code:${s.id}`, CLOSED[s.phase ?? ''] ?? 'Resolved') : undefined
    if (have && have.title === want.title && have.revision === want.revision && have.actions?.[0]?.url === want.actions?.[0]?.url && have.summary === clean(redactSecrets(want.summary), 300)) return
    ctx.inbox.publish(want)
  } catch { /* the Inbox must never break a session */ }
}

/** Boot (manifest inbox.reconcile): everything of ours that still waits on the owner. */
export const reconcileItems = (ctx: Ctx): InboxPublish[] => sessions(ctx).list().flatMap((s) => itemOf(ctx, s) ?? [])
