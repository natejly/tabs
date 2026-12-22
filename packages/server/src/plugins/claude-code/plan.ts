import crypto from 'node:crypto'
import { CODE_PLAN_MAX, type CodePlanAnswerReq, type CodePlanAnswerRes } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError } from '../../util.js'
import { ownerSend } from './runner.js'
import type { Rec } from './store.js'

/**
 * Plans, todo lists and subagent labels for a coding session (docs/coding-orchestration.md rows 26 and 28).
 *
 * Plan mapping per engine, all drawn by the tab as one plan card:
 *  - Claude Code: `ExitPlanMode` is a blocking ask. It goes through the same gate as every other ask (prompts.ask), so Stop all, expiry, the push and
 *    the restart resume card all apply. Only the owner answers Accept / Edit / Reject (answerPlan): no Bot, Skip, allow list or chat rule accepts a plan, and no Bot model answers a question. Edit sends the owner's text as the call's `plan`.
 *  - Codex: a `plan` item is not a request (the turn ends after it), so the plan card's answer is a message to the session (answerPlan, `how: 'message'`).
 *  - ACP: `plan` updates are progress entries, not a proposal: they feed the todo list and draw a read-only plan card.
 * Nobody answering: a Claude plan ask expires through the gate (12 h attended, the short unattended TTL otherwise) and is denied, so the agent stays in plan
 * mode and does nothing; a Codex plan simply waits for the next message. Nothing is ever accepted by silence.
 */

const CUT = '\n\n[plan cut]'
/** The text of the session's latest recorded plan event (a plan that does not wait is only in the event log). */
export function lastPlanEvent(ctx: Ctx, sessionId: string): string | undefined {
  const rows = ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? ORDER BY seq DESC LIMIT 300').all(sessionId) as { data: string }[]
  for (const r of rows) {
    try { const e = JSON.parse(r.data) as { kind?: string; name?: string; input?: { plan?: unknown } }; if (e.kind === 'tool_use' && e.name === 'ExitPlanMode' && typeof e.input?.plan === 'string') return e.input.plan } catch { /* skip */ }
  }
  return undefined
}

/** What an event keeps of a tool call's input. Plans and todo lists keep their shape (a cut one would be a string, and the tab reads fields); anything else over 2 KB is cut. */
export function capEventInput(name: string, input: unknown): unknown {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : undefined
  if (i && name === 'ExitPlanMode' && typeof i.plan === 'string') return { plan: i.plan.length > CODE_PLAN_MAX ? `${i.plan.slice(0, CODE_PLAN_MAX)}${CUT}` : i.plan }
  if (i && name === 'TodoWrite' && Array.isArray(i.todos)) return { todos: i.todos.slice(0, 50).map((t) => { const x = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>; return { content: String(x.content ?? '').slice(0, 200), status: String(x.status ?? 'pending').slice(0, 20), ...(typeof x.activeForm === 'string' ? { activeForm: x.activeForm.slice(0, 200) } : {}) } }) }
  // A task-list call keeps its fields too: a long description cut to a string dropped the task from the checklist.
  if (i && (name === 'TaskCreate' || name === 'TaskUpdate')) { const cut = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined); const o = { taskId: typeof i.taskId === 'number' ? String(i.taskId) : cut(i.taskId, 40), status: cut(i.status, 20), subject: cut(i.subject, 200), description: cut(i.description, 500), activeForm: cut(i.activeForm, 200) }; return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) }
  if (i && (name === 'Agent' || name === 'Task') && typeof i.prompt === 'string' && i.prompt.length > 1000) return { ...i, prompt: `${i.prompt.slice(0, 1000)}…` } // a cut JSON string would hide the description and type the card reads
  if (i && name === 'Workflow' && typeof i.script === 'string') return { ...i, script: i.script.length > 65_536 ? `${i.script.slice(0, 65_536)}${CUT}` : i.script } // the workflow script is what the block's "Script" shows
  const j = JSON.stringify(input) ?? ''
  return j.length <= 2048 ? input : `${j.slice(0, 2048)}...`
}

// ---- subagent names ----
/** The label of a subagent in a card or the transcript. It is worker text: one short line, no control characters, secrets scrubbed. */
export const subagentLabel = (raw: unknown): string | undefined => {
  const s = typeof raw === 'string' ? redactSecrets(raw).replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : ''
  return s || undefined
}
const KEEP = 400
interface Subs { tasks: Map<string, string | undefined>; calls: Map<string, string | undefined> }
const subs = new WeakMap<object, Subs>()
const regOf = (rec: object): Subs => { let r = subs.get(rec); if (!r) subs.set(rec, (r = { tasks: new Map(), calls: new Map() })); return r }
const put = <V>(m: Map<string, V>, k: string, v: V): void => { m.set(k, v); if (m.size > KEEP) m.delete(m.keys().next().value as string) }

/**
 * One assistant-message block. A Task/Agent call remembers the subagent it starts (its `subagent_type`, else its description); a call made inside a subagent
 * message (`parent_tool_use_id` set) is remembered as that subagent's. Returns whether the block is a subagent's and its name, for the event log.
 */
export function trackSub(rec: object, parentToolUseId: string | null | undefined, b: { id?: string; name?: string; input?: Record<string, unknown> }): { sub: true; name?: string } | undefined {
  const r = regOf(rec)
  if (b.id && (b.name === 'Task' || b.name === 'Agent')) put(r.tasks, b.id, subagentLabel(b.input?.subagent_type) ?? subagentLabel(b.input?.description))
  if (!parentToolUseId) return undefined
  const name = r.tasks.get(parentToolUseId)
  if (b.id) put(r.calls, b.id, name)
  return { sub: true, ...(name ? { name } : {}) }
}
/** The subagent behind an ask: by the call that raised it, else the SDK's own `agentID` (an unnamed one). undefined = the session itself. */
export function subOf(rec: object, toolUseId: string | undefined, agentId?: string): { name?: string } | undefined {
  const r = subs.get(rec)
  if (toolUseId && r?.calls.has(toolUseId)) { const name = r.calls.get(toolUseId); return name ? { name } : {} }
  if (agentId && r?.tasks.has(agentId)) { const name = r.tasks.get(agentId); return name ? { name } : {} } // Codex passes the spawn call that made the sub-agent
  return agentId ? {} : undefined
}
/** "subagent "reviewer"" / "a subagent", for headings and notes. */
export const subWords = (s: { name?: string }): string => (s.name ? `subagent "${s.name}"` : 'a subagent')

// ---- answering a plan ----
/** approvalId -> why the owner rejected the plan, read once by prompts.ask when the gate says denied. */
const reasons = new Map<string, string>()
export const takeReason = (approvalId: string): string | undefined => { const r = reasons.get(approvalId); reasons.delete(approvalId); return r }

/** approvalId -> the whole plan a waiting ask holds (the card may show less of it), so an Accept can be checked against what the owner saw. */
const planInputs = new Map<string, string>()
export const holdPlan = (approvalId: string, plan: string): void => void planInputs.set(approvalId, plan)
export const dropPlan = (approvalId: string): void => void planInputs.delete(approvalId)
export const sha256 = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')

/** approvalId -> the owner's edited plan, read once by prompts.ask when the gate says approved. The gate's settle takes no edits (gatectx.ts), so the plugin applies the edit to the call itself. */
const edits = new Map<string, string>()
export const takeEdit = (approvalId: string): string | undefined => { const r = edits.get(approvalId); edits.delete(approvalId); return r }

const norm = (s: string): string => s.replace(/\r\n/g, '\n').trim()
/** True while the session's wait is a plan ask. */
export const planAsk = (rec: Pick<Rec, 'waiting'>): string | undefined => (rec.waiting?.kind === 'approval' && rec.waiting.toolName === 'ExitPlanMode' ? rec.waiting.approvalId : undefined)

/** A plan only the owner may answer is open: a Claude plan ask waiting, or another engine's proposed plan (answered by a message) with no owner message since. A Bot's or outside agent's message must not answer it. */
export function planOpen(ctx: Ctx, rec: Pick<Rec, 'id' | 'waiting' | 'engine'>): boolean {
  if (planAsk(rec)) return true
  if (!rec.engine || rec.engine === 'claude-code') return false // a Claude plan is an ask (above): its answer never travels as a message
  const rows = ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? ORDER BY seq DESC LIMIT 300').all(rec.id) as { data: string }[]
  for (const r of rows) {
    try {
      const e = JSON.parse(r.data) as { kind?: string; name?: string; from?: string }
      if (e.kind === 'note' && (e.from === 'owner' || e.from === 'terminal')) return false
      if (e.kind === 'tool_use' && e.name === 'ExitPlanMode') return true
    } catch { /* skip */ }
  }
  return false
}

/** The owner's answer to a proposed plan. A Claude plan is a waiting ask (settled through the gate); any other plan is a message to the session. */
export async function answerPlan(ctx: Ctx, rec: Rec, b: CodePlanAnswerReq): Promise<CodePlanAnswerRes> {
  const reason = redactSecrets((b.reason ?? '').replace(/\s+/g, ' ').trim()).slice(0, 500)
  const plan = b.plan === undefined ? undefined : norm(b.plan)
  const id = planAsk(rec)
  if (id) {
    if (b.approvalId !== id) throw new HttpError(409, 'The session asked for something else since; look at the plan again.')
    if (b.decision === 'reject') {
      if (reason) reasons.set(id, reason)
      if (!ctx.gate.settle(id, 'deny')) { reasons.delete(id); throw new HttpError(409, 'That plan was already answered') }
      return { ok: true, how: 'gate' }
    }
    if (plan !== undefined) {
      if (!plan) throw new HttpError(400, 'The plan is empty')
      if (plan.length > CODE_PLAN_MAX) throw new HttpError(400, `The plan is longer than ${CODE_PLAN_MAX.toLocaleString('en-US')} characters`)
    }
    if (plan !== undefined) edits.set(id, plan)
    if (plan === undefined) { // a plain Accept approves the plan as it is: it must be the text the owner saw, and all of it
      const whole = planInputs.get(id)
      if (whole === undefined) throw new HttpError(409, 'That plan can no longer be checked. Look at it again.')
      if (whole.length > CODE_PLAN_MAX) throw new HttpError(409, `This plan is longer than the ${CODE_PLAN_MAX.toLocaleString('en-US')} characters the tab shows. Edit it to the part you read, then accept.`)
      if (b.textHash !== sha256(whole)) throw new HttpError(409, 'The plan shown is not the plan being accepted. Look at it again.')
    }
    const done = ctx.gate.settle(id, 'allow-once')
    if (!done) { edits.delete(id); throw new HttpError(409, 'That plan was already answered') }
    return { ok: true, how: 'gate' }
  }
  if (b.approvalId) throw new HttpError(409, 'That plan was already answered')
  if (b.decision === 'accept' && plan !== undefined && (!plan || plan.length > CODE_PLAN_MAX)) throw new HttpError(400, plan ? 'The plan is too long' : 'The plan is empty')
  if (b.decision === 'accept' && plan === undefined) { // a plain Accept approves the proposed plan whole: the one the owner saw, and not a cut one
    const seen = lastPlanEvent(ctx, rec.id)
    if (seen === undefined) throw new HttpError(409, 'There is no plan to accept.')
    if (seen.endsWith(CUT)) throw new HttpError(409, `This plan is longer than the ${CODE_PLAN_MAX.toLocaleString('en-US')} characters the tab shows. Edit it to the part you read, then accept.`)
    if (b.textHash !== sha256(seen)) throw new HttpError(409, 'The plan shown is not the plan being accepted. Look at it again.')
  }
  const text = b.decision === 'reject'
    ? `The owner rejected your plan${reason ? `: ${reason}` : ''}. Revise it and propose a new one. Do not start implementing yet.`
    : plan !== undefined ? `The owner edited your plan and accepted it. Implement this version:\n\n${plan}` : 'The owner accepted your plan. Implement it now.'
  if (rec.state === 'stopped' || rec.state === 'failed' || rec.discardedAt) throw new HttpError(409, 'This session has ended, so there is nobody to answer.')
  const r = await ownerSend(ctx, rec.id, text, false) // the same owner check and queueing as the owner's own message
  return { ok: true, how: 'message', queued: r.queued }
}
