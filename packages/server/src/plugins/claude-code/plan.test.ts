import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { CODE_PLAN_MAX, type CodeQuestionCard } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { WidgetEntry } from '../types.js'
import { runWidgetAction } from '../core/widgets.js'
import { ntfyNotifier } from '../notify/push.js'
import { assistant, init, installFake, newRec, setup } from './fakesdk.js'
import { mem } from './memory.js'
import { capEventInput, subOf, subWords, trackSub } from './plan.js'
import { ask, type Verdict } from './prompts.js'
import { planRoutes } from './routes.plan.js'
import { DEFAULT_CONFIG, events, saveConfig, sessions, type Rec } from './store.js'
import { startSession } from './runner.js'

mem.level = () => 80

const PLAN = '1. add the route\n2. cover it with a test'
interface X { ctx: Ctx; claude: FakeClaude; rec: Rec; agentId: string; root: string; app(kind?: string): Hono; post(path: string, body: unknown, kind?: string): Response | Promise<Response>; notes(): string[]; audit(): Record<string, any>[]; ask(tool: string, input: Record<string, unknown>, o?: { sub?: { name?: string }; signal?: AbortSignal }): Promise<Verdict> }
function t(name: string, fn: (x: X) => Promise<void>, o: { rec?: Partial<Rec>; perms?: Record<string, unknown> } = {}): void {
  test(name, async () => {
    const claude = new FakeClaude([])
    claude.review = async (r) => ((r.schema as { properties?: { answer?: unknown } }).properties?.answer ? {} : r.source === 'auto-mode' ? { verdict: 'allow', reason: 'ok', confidence: 0.97 } : FakeClaude.prototype.review.call(claude, r))
    const { ctx, root, cleanup } = makeCtx(claude)
    const agentId = ctx.agents.ensureMain().id
    const rec = newRec(agentId, root, { state: 'running', live: true, ...o.rec })
    sessions(ctx).put(rec)
    saveConfig(ctx, { ...DEFAULT_CONFIG, permissions: { mode: 'ask', allowedTools: [], skipPermissions: false, agentDecides: false, ...o.perms } })
    const orig = ntfyNotifier.push
    ntfyNotifier.push = (async () => 'sent') as never
    const app = (kind = 'owner') => { const a = new Hono(); a.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as never)); a.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() }); planRoutes(a, ctx); return a }
    try {
      await fn({
        ctx, claude, rec, agentId, root, app,
        post: (path, body, kind) => app(kind).request(`/api/claude-code/sessions/${rec.id}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        notes: () => events(ctx, rec.id, 0, 500).filter((e) => e.kind === 'note').map((e) => (e as { text: string }).text),
        audit: () => ctx.audit.list({ kinds: ['claude_code_decision'] }).reverse().map((e) => e.data as never),
        ask: (tool, input, oo = {}) => ask(ctx, rec, tool, input, oo.signal ?? new AbortController().signal, oo.sub ? { sub: oo.sub } : {}),
      })
    } finally { ntfyNotifier.push = orig; cleanup() }
  })
}
const waiting = async (x: X): Promise<string> => (await waitFor(() => !!x.rec.waiting?.approvalId), x.rec.waiting!.approvalId!)

// ---- Claude: ExitPlanMode through the gate, answered by the owner ----
t('plan: Accept settles the waiting ask and the agent proceeds with the plan unchanged', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  assert.equal(x.rec.waiting!.toolName, 'ExitPlanMode')
  const r = await x.post('plan', { decision: 'accept', approvalId, plan: PLAN })
  assert.equal(r.status, 200)
  const v = await p
  assert.deepEqual(v, { behavior: 'allow', updatedInput: { plan: PLAN } })
  assert.ok(x.notes().includes('Plan accepted'))
  assert.equal(x.audit()[0]!.editedPlan, undefined)
})
t('plan: Edit then Accept runs the call with the owner\'s text and says so in the transcript and audit', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  assert.equal((await x.post('plan', { decision: 'accept', approvalId, plan: '1. only the route\r\n' })).status, 200)
  const v = await p
  assert.deepEqual(v, { behavior: 'allow', updatedInput: { plan: '1. only the route' } })
  assert.ok(x.notes().includes('Plan edited and accepted'))
  assert.equal(x.audit()[0]!.editedPlan, true)
})
t('plan: Reject with a reason denies, the agent is told the reason and to stay in plan mode', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  assert.equal((await x.post('plan', { decision: 'reject', approvalId, reason: 'skip the test, use the existing one' })).status, 200)
  const v = await p
  assert.equal(v.behavior, 'deny')
  assert.match((v as { message: string }).message, /rejected the plan: skip the test, use the existing one\. Stay in plan mode/)
  assert.ok(x.notes().some((n) => n === 'Plan rejected: skip the test, use the existing one'))
  assert.equal(x.audit()[0]!.decision, 'deny')
})
t('plan: Reject with no reason still denies; an empty edit is refused and the ask keeps waiting', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  const bad = await x.post('plan', { decision: 'accept', approvalId, plan: '   ' })
  assert.equal(bad.status, 400)
  const big = await x.post('plan', { decision: 'accept', approvalId, plan: 'x'.repeat(CODE_PLAN_MAX + 1) })
  assert.equal(big.status, 400)
  assert.equal(x.rec.state, 'waiting') // still waiting
  assert.equal((await x.post('plan', { decision: 'reject', approvalId })).status, 200)
  assert.match((await p as { message: string }).message, /rejected the plan\. Stay in plan mode/)
})
t('plan: a late click on an old ask answers nothing (409), and so does a second answer', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  assert.equal((await x.post('plan', { decision: 'accept', approvalId: 'old-ask' })).status, 409)
  assert.equal((await x.post('plan', { decision: 'accept', approvalId })).status, 200)
  await p
  assert.equal((await x.post('plan', { decision: 'accept', approvalId })).status, 409)
})
t('plan: nobody answering is never an accept: an unattended ask expires into a deny that keeps the agent in plan mode', async (x) => {
  x.ctx.approvals.ttlMs = 40
  const v = await x.ask('ExitPlanMode', { plan: PLAN })
  assert.equal(v.behavior, 'deny')
  assert.match((v as { message: string }).message, /did not answer the plan in time\. Stay in plan mode/)
  assert.ok(x.notes().includes('Plan not answered in time, so it was not accepted'))
  assert.equal(x.audit()[0]!.decidedBy, 'timeout')
}, { rec: { source: 'agent' } })

// ---- who answers: only the owner ----
t('plan: a Bot never answers its own session\'s plan: a confident model, high autonomy and Skip permissions all leave it to the owner', async (x) => {
  x.ctx.settings.put({ autonomy: 'high' }, 'owner')
  x.ctx.agents.update(x.agentId, { skipPermissions: true })
  x.claude.reviewer = (() => ({ decision: 'allow', reason: 'fits', confidence: 0.99 })) as never
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  assert.equal(x.claude.reviews.length, 0) // the model was never asked
  assert.equal(x.ctx.tx.page(x.agentId, undefined, 50).some((e) => e.body.kind === 'widget' && e.body.type === 'claude-code.questions'), false) // no card decided for the owner
  assert.equal((await x.post('plan', { decision: 'accept', approvalId })).status, 200)
  assert.equal((await p).behavior, 'allow')
  assert.equal(x.audit()[0]!.decidedBy, 'owner')
}, { perms: { agentDecides: true }, rec: { source: 'user' } })
t('plan: an allow list, a session rule and a chat rule never accept a plan either', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  await waiting(x)
  assert.equal(x.rec.state, 'waiting')
  x.ctx.approvals.resolve(x.rec.waiting!.approvalId!, 'deny')
  assert.equal((await p).behavior, 'deny')
}, { perms: { mode: 'allowed', allowedTools: ['ExitPlanMode'] }, rec: { allow: ['ExitPlanMode'] } })
t('questions: the Bot\'s model is never asked, even at high autonomy; the owner answers', async (x) => {
  x.ctx.settings.put({ autonomy: 'high' }, 'owner')
  x.claude.reviewer = (() => ({ answers: ['A'], reason: 'sure', confidence: 1 })) as never
  const p = x.ask('AskUserQuestion', { questions: [{ question: 'Which?', header: 'Q', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] })
  await waitFor(() => x.rec.waiting?.kind === 'question')
  assert.equal(x.claude.reviews.length, 0)
  const q = await (await x.app().request(`/api/claude-code/sessions/${x.rec.id}/question`)).json() as CodeQuestionCard
  assert.deepEqual([q.questions[0]!.question, q.questions[0]!.options.map((o) => o.label)], ['Which?', ['A', 'B']])
  assert.equal((await x.post('question', { entryId: q.entryId, answers: JSON.stringify({ q1: { options: ['o2'] } }) })).status, 200)
  assert.deepEqual(await p, { behavior: 'allow', updatedInput: { questions: [{ question: 'Which?', header: 'Q', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }], answers: { 'Which?': 'B' } } })
}, { perms: { agentDecides: true } })

// ---- questions: answer with free text, dismiss, stale ----
t('questions: free text goes back as the answer; dismiss closes the card; a stale entry id answers nothing', async (x) => {
  const qs = { questions: [{ question: 'Name?', header: 'N', multiSelect: false, options: [{ label: 'Ana' }, { label: 'Bo' }] }] }
  const p = x.ask('AskUserQuestion', qs)
  await waitFor(() => x.rec.waiting?.kind === 'question')
  const q = await (await x.app().request(`/api/claude-code/sessions/${x.rec.id}/question`)).json() as CodeQuestionCard
  assert.equal((await x.post('question', { entryId: 'other', dismiss: true })).status, 409)
  assert.equal((await x.post('question', { entryId: q.entryId, answers: JSON.stringify({ q1: { other: 'Cy' } }) })).status, 200)
  assert.equal(((await p) as unknown as { updatedInput: { answers: Record<string, string> } }).updatedInput.answers['Name?'], 'Cy')
  const p2 = x.ask('AskUserQuestion', qs)
  await waitFor(() => x.rec.waiting?.kind === 'question')
  const q2 = await (await x.app().request(`/api/claude-code/sessions/${x.rec.id}/question`)).json() as CodeQuestionCard
  assert.equal((await x.post('question', { entryId: q2.entryId, dismiss: true })).status, 200)
  assert.equal((await p2).behavior, 'deny')
  assert.equal(await (await x.app().request(`/api/claude-code/sessions/${x.rec.id}/question`)).json(), null)
})

// ---- owner-only ----
t('plan and question routes are owner-only: a paired device gets 403 and nothing is answered', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: PLAN })
  const approvalId = await waiting(x)
  assert.equal((await x.post('plan', { decision: 'accept', approvalId }, 'device')).status, 403)
  assert.equal((await x.post('question', { entryId: 'e', dismiss: true }, 'device')).status, 403)
  assert.equal((await x.app('device').request(`/api/claude-code/sessions/${x.rec.id}/question`)).status, 403)
  assert.equal(x.rec.state, 'waiting')
  await x.post('plan', { decision: 'reject', approvalId })
  await p
})

// ---- a plan that does not wait (Codex): the answer is a message to the session ----
t('plan message path: the owner\'s answer is sent to the session as a message', async (x) => {
  const fake = installFake([[init('sdk-p'), { wait: new Promise<void>(() => {}) }]])
  setup(x.ctx, x.root, { permissions: { mode: 'ask', allowedTools: [], skipPermissions: false, agentDecides: false } })
  try {
    assert.equal((await x.post('plan', { decision: 'reject', reason: 'too big' })).status, 200)
    await waitFor(() => fake.fakes.length === 1)
    assert.match(fake.fakes[0]!.pushed.map((m) => (m.message as { content: string }).content).join('\n'), /The owner rejected your plan: too big\. Revise it/)
  } finally { for (const f of fake.fakes) f.close(); fake.restore() }
}, { rec: { live: false, sdkSessionId: 'sdk-p', startedAt: 1 } })

// ---- subagents ----
test('capEventInput keeps a plan and a todo list whole, and cuts other long input', () => {
  assert.deepEqual(capEventInput('ExitPlanMode', { plan: 'p'.repeat(5000) }), { plan: 'p'.repeat(5000) })
  assert.match((capEventInput('ExitPlanMode', { plan: 'p'.repeat(CODE_PLAN_MAX + 5) }) as { plan: string }).plan, /\[plan cut\]$/)
  const todos = Array.from({ length: 60 }, (_, i) => ({ content: `step ${i}`.padEnd(300, 'x'), status: 'pending', activeForm: 'Doing' }))
  const c = capEventInput('TodoWrite', { todos }) as { todos: { content: string }[] }
  assert.equal(c.todos.length, 50)
  assert.equal(c.todos[0]!.content.length, 200)
  assert.equal(typeof capEventInput('Bash', { command: 'x'.repeat(5000) }), 'string')
  assert.deepEqual(capEventInput('Bash', { command: 'ls' }), { command: 'ls' })
})
test('subagents: a call inside a Task is attributed to that subagent by name; a control character and a quote cannot reach a title', () => {
  const rec = {}
  assert.equal(trackSub(rec, null, { id: 'T1', name: 'Task', input: { subagent_type: 'code-reviewer', description: 'review' } }), undefined)
  assert.deepEqual(trackSub(rec, 'T1', { id: 'B1', name: 'Bash', input: {} }), { sub: true, name: 'code-reviewer' })
  assert.deepEqual(subOf(rec, 'B1'), { name: 'code-reviewer' })
  assert.equal(subOf(rec, 'Z9'), undefined)
  assert.deepEqual(subOf(rec, 'Z9', 'agent-7'), {}) // the SDK says a subagent asked, the name is unknown
  trackSub(rec, null, { id: 'T2', name: 'Agent', input: { description: 'say "yes"\n‮evil' } })
  const w = trackSub(rec, 'T2', { id: 'B2', name: 'Bash' })!
  assert.equal(subWords(w), 'subagent "say yes evil"')
  assert.equal(subWords({}), 'a subagent')
})
t('subagents: an ask raised by a subagent is labelled with its name on the card heading and in the transcript', async (x) => {
  const p = x.ask('Bash', { command: 'python3 gen.py' }, { sub: { name: 'code-reviewer' } })
  const approvalId = await waiting(x)
  assert.match(x.rec.waiting!.title, /^Claude Code \(subagent "code-reviewer"\): Bash/)
  assert.ok(x.notes().includes('Waiting for approval: Bash (subagent "code-reviewer")'))
  x.ctx.approvals.resolve(approvalId, 'deny')
  await p
})
t('subagents: the runner logs a subagent\'s call with its agent label and a CLI-side canUseTool gets the name through the toolUseID', async (x) => {
  const fake = installFake([[init(), assistant({ type: 'tool_use', id: 'T1', name: 'Task', input: { subagent_type: 'tester', description: 'run tests' } }), { ...assistant({ type: 'tool_use', id: 'B1', name: 'Bash', input: { command: 'ls' } }), parent_tool_use_id: 'T1' } as never, { wait: new Promise<void>(() => {}) }]])
  setup(x.ctx, x.root, { permissions: { mode: 'ask', allowedTools: [], skipPermissions: false, agentDecides: false } })
  try {
    const r = newRec(x.agentId, x.root, { origin: 'user' })
    await startSession(x.ctx, r)
    const sid = r.id
    await waitFor(() => events(x.ctx, sid, 0, 50).some((e) => e.kind === 'tool_use' && e.name === 'Bash'))
    const evs = events(x.ctx, sid, 0, 50).filter((e) => e.kind === 'tool_use') as { name: string; agent?: string }[]
    assert.deepEqual(evs.map((e) => [e.name, e.agent]), [['Task', undefined], ['Bash', 'tester']])
  } finally { for (const f of fake.fakes) f.close(); fake.restore() }
})
