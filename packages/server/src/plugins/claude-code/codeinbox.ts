import type { InboxPublish } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { clean } from '../../inbox.js'
import { redactSecrets } from '../../redact.js'
import { measuredLine } from './facts.js'
import { repoOf, sessions, type Rec } from './store.js'

/** The one Inbox item (`code:<sessionId>`) a task has while it waits on the owner; undefined when it does not. Titles lead with the card's state word (the desktop's PHASE_VOCAB), so a phone reads the same vocabulary. */
export function itemOf(ctx: Ctx, s: Rec): InboxPublish | undefined {
  const phase = s.phase
  if (phase !== 'needs_you' && phase !== 'ready' && phase !== 'failed') return undefined
  // An approval already has its own Inbox item that links to the card: do not duplicate it. Terminal prompts and post-restart cards have none.
  if (phase === 'needs_you' && s.waiting?.approvalId && ctx.inbox.get(`approval:${s.waiting.approvalId}`)) return undefined
  const r = s.result
  const where = `${repoOf(ctx, s.repoId)?.label ?? s.repoId}${s.branch ? ` · ${s.branch}` : ''}`
  const base = { id: `code:${s.id}`, pluginId: 'claude-code', agentId: s.agentId, actionable: true, href: `chat/${s.agentId}${s.cardId ? `?entry=${s.cardId}` : ''}`, revision: phase }
  if (phase === 'needs_you') return { ...base, kind: 'question', title: `Needs you: ${s.title}`, summary: `${where}. ${s.waiting?.kind === 'resume' ? 'It was cut off by a restart: Resume continues it.' : s.waiting?.title ?? s.step ?? 'It is waiting for your answer.'}` }
  if (phase === 'failed') return { ...base, kind: 'result', title: `Failed: ${s.title}`, summary: `${where}. ${s.error ?? 'It failed.'}` }
  const review = r?.pr ? `PR ${r.pr.url} (${r.pr.state}${r.pr.draft ? ', draft' : ''})` : r?.reviewOn === 'branch' ? 'Pushed, no pull request' : 'Not pushed: the work is local only'
  return { ...base, kind: 'result', title: `Ready for review: ${s.title}`, summary: `${where}. ${review}. ${measuredLine(r)}`, ...(r?.pr ? { actions: [{ id: 'pr', label: 'Open pull request', style: 'primary' as const, url: r.pr.url }] } : {}) }
}

/** Publish, update or retract the task's item to match its phase. Idempotent; a no-op when nothing changed. Never throws. */
export function syncInbox(ctx: Ctx, s: Rec): void {
  try {
    const want = itemOf(ctx, s)
    const have = ctx.inbox.get(`code:${s.id}`)
    if (!want) return have ? ctx.inbox.retract(`code:${s.id}`) : undefined
    if (have && have.title === want.title && have.revision === want.revision && have.href === want.href && have.actions?.[0]?.url === want.actions?.[0]?.url && have.summary === clean(redactSecrets(want.summary), 300)) return
    ctx.inbox.publish(want)
  } catch { /* the Inbox must never break a session */ }
}

/** Boot (manifest inbox.reconcile): everything of ours that still waits on the owner. */
export const reconcileItems = (ctx: Ctx): InboxPublish[] => sessions(ctx).list().flatMap((s) => itemOf(ctx, s) ?? [])
