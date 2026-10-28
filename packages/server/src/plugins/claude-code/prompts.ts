import type { CodeWaiting } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { EXPIRED_REASON } from '../../approvals.js'
import { cap, HttpError, uid } from '../../util.js'
import type { Target } from '../../tools/types.js'
import type { WidgetType } from '../types.js'
import { collectAnswers, parseQuestions, type Questions } from '../core/widgets.js'
import { ntfyNotifier } from '../notify/push.js'
import { autoAllowed, dangerous, detailOf, segments, surfaceFor, targetFor, words } from './perms.js'
import { brief, decide, policyEnv } from './policy.js'
import { liveRec, note, resume, save, setState, steer } from './runner.js'
import { config, repoOf, sessions, type Rec } from './store.js'

/** One verdict for the SDK's `canUseTool` and the TUI's PermissionRequest hook. */
export type Verdict = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string }
type By = 'owner' | 'bot' | 'rule' | 'session' | 'timeout' | 'restart'

const audit = (ctx: Ctx, rec: Rec, toolName: string, decision: 'allow' | 'deny', decidedBy: By, reason: string, extra: Record<string, unknown> = {}): void =>
  void ctx.audit.log('claude_code_decision', rec.agentId, { sessionId: rec.id, toolName, decision, decidedBy, reason: reason.slice(0, 300), ...extra })

// ---- session allow list ----
const MULTI = new Set(['git', 'pnpm', 'npm', 'yarn', 'npx', 'docker', 'cargo', 'go', 'gh', 'make', 'swift', 'xcodebuild', 'kubectl', 'terraform'])
const OPAQUE = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'sudo', 'doas', 'env', 'eval', 'xargs', 'exec', 'command', 'nohup', 'time', 'timeout', 'watch'])
/**
 * What "Always allow for this session" remembers: the tool name, or for Bash `Bash:<program>` / `Bash:<program> <subcommand>` per segment.
 * ponytail: segment-level prefixes only, not a shell parser. Substitutions, redirects, wrappers (sh -c, sudo, env, xargs) and a lone & are
 * never remembered (empty list). Upgrade to destructive.parse argv matching if the ceiling bites.
 */
export function allowKeys(toolName: string, input: Record<string, unknown>): string[] {
  if (toolName === 'ExitPlanMode' || toolName === 'AskUserQuestion') return []
  if (toolName !== 'Bash') return [toolName]
  const cmd = typeof input.command === 'string' ? input.command : ''
  if (!cmd.trim() || /\$\(|`|>|<\(|(^|[^&])&([^&]|$)/.test(cmd)) return []
  const keys: string[] = []
  for (const seg of segments(cmd)) {
    const w = words(seg)
    while (/^[A-Za-z_]\w*=/.test(w[0] ?? '')) w.shift()
    if (!w[0] || OPAQUE.has(w[0])) return []
    const sub = MULTI.has(w[0]) ? w.slice(1).find((x) => !x.startsWith('-')) : undefined
    keys.push(`Bash:${w[0]}${sub ? ` ${sub}` : ''}`)
  }
  return keys
}

// ---- pending asks ----
/** Pending asks per session, oldest first: two parallel prompts must both resolve before the state returns to running. */
const pendingAsks = new WeakMap<Rec, CodeWaiting[]>()
function wait(ctx: Ctx, rec: Rec, w: CodeWaiting): void {
  pendingAsks.set(rec, [...(pendingAsks.get(rec) ?? []), w])
  rec.waiting = w
  rec.step = 'Waiting for your approval'
  setState(ctx, rec, 'waiting')
}
function unwait(ctx: Ctx, rec: Rec, w: CodeWaiting, aborted: boolean): void {
  const left = (pendingAsks.get(rec) ?? []).filter((a) => a !== w)
  pendingAsks.set(rec, left)
  if (aborted || rec.state !== 'waiting') return
  if (left.length) (rec.waiting = left[left.length - 1], save(ctx, rec, true))
  else (delete rec.waiting, rec.step === 'Waiting for your approval' && (rec.step = 'Thinking'), setState(ctx, rec, 'running'))
}
const push = (ctx: Ctx, rec: Rec, title: string, message: string, click: string): void =>
  void Promise.resolve(ntfyNotifier.push(ctx, rec.agentId, { title, message, urgent: true, click })).catch(() => {})

// ---- AskUserQuestion: a durable card, answered from chat, the session view, or iOS ----
interface QData extends Questions { sessionId: string; resume?: { toolName: string; title: string } }
type Reply = { answers: string[] } | { dismissed: true }
/** entryId -> settle. No entry = nothing is waiting in this process (server restarted): the action resumes the session instead. */
const waiters = new Map<string, (r: Reply) => void>()

async function askQuestions(ctx: Ctx, rec: Rec, t: Target, input: Record<string, unknown>, signal: AbortSignal): Promise<Verdict> {
  const qs = (Array.isArray(input.questions) ? input.questions : []) as { question?: string; header?: string; options?: { label?: string }[]; multiSelect?: boolean }[]
  let data: QData
  try {
    data = {
      sessionId: rec.id,
      ...parseQuestions({
        title: `Claude Code: ${qs[0]?.header || qs[0]?.question || 'question'}`.slice(0, 200),
        questions: qs.map((q, i) => ({ id: `q${i + 1}`, header: q.header?.slice(0, 24) || undefined, question: String(q.question ?? '').slice(0, 300), multi: q.multiSelect === true, options: (q.options ?? []).map((o, k) => ({ id: `o${k + 1}`, label: String(o.label ?? '').slice(0, 80) })) })),
      }, 4),
    }
  } catch { return { behavior: 'deny', message: 'Boathouse could not show those questions. Ask the owner in plain text instead.' } }
  const e = ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.questions', data, fallback: `${data.title}: ${data.questions.map((q) => q.question).join(' / ')}`.slice(0, 600), state: 'active' })
  const w: CodeWaiting = { kind: 'question', entryId: e.entryId, title: data.title }
  wait(ctx, rec, w)
  note(ctx, rec, `Waiting for your answer: ${data.title}`)
  push(ctx, rec, 'Claude Code has a question', `${data.title} needs your answer`, `boathouse://chat/${t.tAgentId}?entry=${e.entryId}`)
  const unattended = rec.source !== 'user'
  let timer: NodeJS.Timeout | undefined
  let off = (): void => {}
  const r = await new Promise<Reply | 'timeout' | 'abort'>((resolve) => {
    waiters.set(e.entryId, resolve)
    if (unattended) timer = setTimeout(() => resolve('timeout'), ctx.approvals.ttlMs)
    const onAbort = (): void => resolve('abort')
    off = () => signal.removeEventListener('abort', onAbort)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  clearTimeout(timer)
  off()
  waiters.delete(e.entryId)
  unwait(ctx, rec, w, signal.aborted)
  if (typeof r === 'object' && 'answers' in r) {
    audit(ctx, rec, 'AskUserQuestion', 'allow', 'owner', 'answered')
    note(ctx, rec, 'Answered')
    return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(qs.map((q, i) => [String(q.question ?? ''), r.answers[i] ?? ''])) } }
  }
  const why = r === 'timeout' ? 'No answer in time' : r === 'abort' ? 'Cancelled' : 'Dismissed'
  ctx.tx.update(e.entryId, { state: 'done', note: why })
  audit(ctx, rec, 'AskUserQuestion', 'deny', r === 'timeout' ? 'timeout' : 'owner', why)
  return { behavior: 'deny', message: r === 'timeout' ? 'No answer in time; make a reasonable assumption and say so' : r === 'abort' ? 'Cancelled' : 'The owner dismissed the question without answering; make a reasonable assumption and say so' }
}

// ---- the one entry point ----
/**
 * Decide one prompt of a Claude Code session: AskUserQuestion -> a question card; everything else (incl. ExitPlanMode) is
 * dangerous -> owner always; else session allow list, config rules, the Bot's autonomy (judge), then the owner's approval card.
 * Every decision is audited as `claude_code_decision`.
 */
export async function ask(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>, signal: AbortSignal, o: { title?: string; displayName?: string } = {}): Promise<Verdict> {
  const t = targetFor(ctx, rec)
  if (!t) return { behavior: 'deny', message: 'The Bot that owns this session no longer exists' }
  if (toolName === 'AskUserQuestion') return askQuestions(ctx, rec, t, input, signal)
  const perms = config(ctx).permissions
  const plan = toolName === 'ExitPlanMode'
  const risky = dangerous(toolName, input)
  const keys = risky ? [] : allowKeys(toolName, input)
  const allow = (by: By, reason: string): Verdict => (audit(ctx, rec, toolName, 'allow', by, reason), { behavior: 'allow', updatedInput: input })
  if (!risky) {
    if (keys.length && keys.every((k) => rec.allow?.includes(k))) return allow('session', 'allowed for this session')
    if (perms.skipPermissions || autoAllowed(perms, rec.cwd, toolName, input)) return allow('rule', perms.skipPermissions ? 'skip permissions' : 'allowed by the Coding permissions')
    if (perms.agentDecides && !plan) { // a plan is the owner's call, never the Bot's
      const v = await decide({ toolName, toolInput: input, cwd: rec.cwd, repoRoot: repoOf(ctx, rec.repoId)?.path, branch: rec.branch }, (x) => policyEnv.judge(ctx, x, rec.title))
      note(ctx, rec, `${v.decision === 'allow' ? 'Auto-approved' : v.decision === 'deny' ? 'Auto-denied' : 'Escalated to you'}: ${brief(rec.cwd, toolName, input)} — ${v.reason}`)
      if (v.decision === 'allow') return allow('bot', v.reason)
      if (v.decision === 'deny') return (audit(ctx, rec, toolName, 'deny', 'bot', v.reason), { behavior: 'deny', message: `Auto-denied: ${v.reason}` })
    }
  }
  const label = o.displayName ?? toolName
  const heading = plan ? 'Claude Code: approve plan' : `Claude Code: ${label}${risky ? ' (force-push/hard reset)' : ''}`
  const scrub = (s: string): string => ctx.vault?.scrubAll?.(s) ?? s
  let asked = false
  let mine: CodeWaiting | undefined
  const g = await ctx.approvals.gate({
    t, surface: surfaceFor(toolName), toolName: `claude_code.${toolName}`, toolUseId: uid(), toolEntryId: uid(), // no tool entry: the approval card is the card
    input, summary: scrub((plan ? 'Approve the plan' : o.title ?? label).slice(0, 300)), detail: scrub(plan && typeof input.plan === 'string' ? cap(input.plan, 4096) : detailOf(toolName, input)), title: heading, strict: true,
    ...(keys.length ? { remember: 'Always allow for this session' } : {}),
    signal, source: rec.source,
    onAsk: (approvalId) => {
      asked = true
      mine = { kind: 'approval', approvalId, title: heading, toolName, detail: detailOf(toolName, input).slice(0, 1000), ...(keys.length ? { canAlways: true } : {}) }
      wait(ctx, rec, mine)
      note(ctx, rec, plan ? 'Waiting for approval: plan' : `Waiting for approval: ${toolName}`)
      push(ctx, rec, plan ? 'Claude Code plan needs approval' : 'Claude Code needs approval', `${heading} needs your approval`, `boathouse://inbox/approval:${approvalId}`)
    },
  })
  if (mine) unwait(ctx, rec, mine, signal.aborted)
  if (g.ok) {
    if (g.always) (rec.allow = [...new Set([...(rec.allow ?? []), ...keys])], save(ctx, rec))
    if (asked && rec.live) note(ctx, rec, `Approved: ${toolName}${g.always ? ' (always for this session)' : ''}`)
    audit(ctx, rec, toolName, 'allow', 'owner', g.always ? 'always for this session' : 'approved')
    return { behavior: 'allow', updatedInput: g.input ?? input }
  }
  note(ctx, rec, `Denied: ${toolName}${g.steered ? ' (owner replied in chat)' : ''}`)
  audit(ctx, rec, toolName, 'deny', g.reason === EXPIRED_REASON ? 'timeout' : 'owner', g.reason)
  return { behavior: 'deny', message: g.steered ? 'The owner replied in chat instead; ask again if it still matters' : `The owner declined: ${g.reason}` }
}

// ---- the card's actions, and what happens when nothing is waiting any more (restart) ----
const live = (ctx: Ctx, id: string): Rec => {
  const rec = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!rec) throw new HttpError(404, 'That session is gone')
  return rec
}
/** Nobody is awaiting the answer (the server restarted): tell the session what the owner decided, starting it again if it is not live. */
async function relay(ctx: Ctx, rec: Rec, entryId: string, toolName: string, decision: 'allow' | 'deny', prompt: string): Promise<void> {
  if (rec.waiting?.entryId === entryId) { delete rec.waiting; save(ctx, rec, true) }
  audit(ctx, rec, toolName, decision, 'owner', 'answered after a restart', { restart: true })
  if (liveRec(ctx, rec.id)) return steer(ctx, rec.id, prompt)
  const r = await resume(ctx, rec.id, prompt)
  if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Answer again once memory is free.`)
}

export const questionsWidget: WidgetType = {
  parse(v) {
    const d = v as Partial<QData>
    if (typeof d?.sessionId !== 'string') throw new Error('Invalid question card')
    const r = d.resume
    return { ...parseQuestions(v, 4), sessionId: d.sessionId, ...(r && typeof r.toolName === 'string' ? { resume: { toolName: r.toolName.slice(0, 100), title: String(r.title).slice(0, 200) } } : {}) } satisfies QData
  },
  actions: {
    answer: {
      input: { answers: { type: 'string', max: 4000 } },
      async run(ctx, w, input) {
        const d = w.body.data as QData
        const rows = collectAnswers(d, input)
        const text = rows.map((a) => [...a.labels, ...(a.other ? [a.other] : [])].join(', '))
        const f = waiters.get(w.entryId)
        if (f) f({ answers: text })
        else {
          const rec = live(ctx, d.sessionId)
          if (d.resume) {
            const ok = rows[0]?.ids.includes('approve') === true
            await relay(ctx, rec, w.entryId, d.resume.toolName, ok ? 'allow' : 'deny', ok ? `The owner approved "${d.resume.title}" while Boathouse was restarting. Run it now and continue where you stopped.` : `The owner denied "${d.resume.title}". Continue without it, or ask again if it still matters.`)
          } else await relay(ctx, rec, w.entryId, 'AskUserQuestion', 'allow', `The owner answered your questions while Boathouse was restarting:\n${rows.map((a, i) => `${a.q.question}: ${text[i]}`).join('\n')}\nContinue with these answers.`)
        }
        return { state: 'done', note: text.join(' / ').replace(/\s+/g, ' ').slice(0, 200) }
      },
    },
    dismiss: {
      async run(ctx, w) {
        const d = w.body.data as QData
        const f = waiters.get(w.entryId)
        if (f) f({ dismissed: true })
        else {
          const rec = live(ctx, d.sessionId)
          if (rec.waiting?.entryId === w.entryId) { delete rec.waiting; save(ctx, rec, true) }
          audit(ctx, rec, d.resume?.toolName ?? 'AskUserQuestion', 'deny', 'owner', 'dismissed after a restart', { restart: true })
        }
        return { state: 'done', note: 'Dismissed' }
      },
    },
  },
}

/** Boot: a session that was waiting on an approval card gets a resume card (the in-memory waiter died with the process). Question and resume cards are durable as they are. */
export function restoreWaiting(ctx: Ctx, rec: Rec): void {
  const w = rec.waiting
  if (!w) return
  const a = ctx.agents.get(rec.agentId)
  if (w.kind === 'question' || w.kind === 'resume') return
  delete rec.waiting
  if (!a || (!w.approvalId && !w.title)) return
  try {
    const data: QData = {
      title: `Before Boathouse restarted, ${w.title.replace(/^Claude Code: /, '')} was waiting for you`.slice(0, 200), sessionId: rec.id,
      questions: [{ id: 'decision', question: `${w.title}${w.detail ? `: ${w.detail}` : ''}`.slice(0, 300), options: [{ id: 'approve', label: 'Approve and continue' }, { id: 'deny', label: 'Deny' }], multi: false }],
      resume: { toolName: w.toolName ?? 'tool', title: w.title.replace(/^Claude Code: /, '') },
    }
    const e = ctx.tx.add(a.id, a.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.questions', data, fallback: `${data.title}. Approve to continue, or deny.`.slice(0, 600), state: 'active' })
    rec.waiting = { kind: 'resume', entryId: e.entryId, title: w.title, toolName: w.toolName }
  } catch { /* the card is a courtesy: boot must not fail */ }
}
