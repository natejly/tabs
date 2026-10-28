import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { WidgetEntry } from '../types.js'
import { runWidgetAction } from '../core/widgets.js'
import { ntfyNotifier } from '../notify/push.js'
import { init, installFake, newRec, setup } from './fakesdk.js'
import { allowKeys, ask, type Verdict } from './prompts.js'
import { policyEnv } from './policy.js'
import { recoverSessions } from './runner.js'
import { DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'

interface X {
  ctx: Ctx; rec: Rec; agentId: string; root: string; pushes: { title?: string; message: string; click?: string }[]
  ask(tool: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Verdict>
  cards(): WidgetEntry[]
  audit(): { toolName: string; decision: string; decidedBy: string; reason: string; restart?: boolean }[]
}
const perms = (over: Record<string, unknown> = {}) => ({ mode: 'ask' as const, allowedTools: [], skipPermissions: false, agentDecides: false, ...over })

function t(name: string, fn: (x: X) => Promise<void>, o: { rec?: Partial<Rec>; perms?: Record<string, unknown> } = {}): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    const agentId = ctx.agents.ensureMain().id
    const rec = newRec(agentId, root, { state: 'running', live: true, ...o.rec })
    sessions(ctx).put(rec)
    saveConfig(ctx, { ...DEFAULT_CONFIG, permissions: perms(o.perms) })
    const pushes: X['pushes'] = []
    const orig = ntfyNotifier.push
    ntfyNotifier.push = (async (_c: Ctx, _id: string, m: X['pushes'][number]) => (pushes.push(m), 'sent')) as never
    try {
      await fn({
        ctx, rec, agentId, root, pushes,
        ask: (tool, input, signal = new AbortController().signal) => ask(ctx, rec, tool, input, signal),
        cards: () => ctx.tx.page(agentId, undefined, 100).filter((e) => e.body.kind === 'widget' && e.body.type === 'claude-code.questions') as WidgetEntry[],
        audit: () => ctx.audit.list({ kinds: ['claude_code_decision'] }).reverse().map((e) => e.data as never),
      })
    } finally { ntfyNotifier.push = orig; cleanup() }
  })
}

const QS = {
  questions: [
    { question: 'Which database?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres', description: 'big' }, { label: 'SQLite', description: 'small' }] },
    { question: 'Extras?', header: 'Extras', multiSelect: true, options: [{ label: 'Auth', description: 'a' }, { label: 'Cache', description: 'b' }] },
  ],
}
const card = async (x: X): Promise<WidgetEntry> => (await waitFor(() => x.cards().length === 1), x.cards()[0]!)
const answers = (o: Record<string, unknown>) => ({ answers: JSON.stringify(o) })

t('AskUserQuestion posts a durable card, pings the owner, and the answer action allows with answers keyed by question text', async (x) => {
  const p = x.ask('AskUserQuestion', QS)
  const c = await card(x)
  assert.equal(c.body.state, 'active')
  assert.equal(x.rec.state, 'waiting')
  assert.deepEqual([x.rec.waiting?.kind, x.rec.waiting?.entryId], ['question', c.entryId])
  assert.equal(x.pushes.length, 1)
  assert.equal(x.pushes[0]!.click, `boathouse://chat/${x.agentId}?entry=${c.entryId}`)
  const d = c.body.data as { sessionId: string; questions: { id: string; question: string; options: { label: string }[]; multi: boolean }[] }
  assert.equal(d.sessionId, x.rec.id)
  assert.deepEqual(d.questions.map((q) => [q.id, q.question, q.multi, q.options.map((o) => o.label)]), [['q1', 'Which database?', false, ['Postgres', 'SQLite']], ['q2', 'Extras?', true, ['Auth', 'Cache']]])
  await runWidgetAction(x.ctx, c.entryId, 'answer', answers({ q1: { options: ['o2'] }, q2: { options: ['o1', 'o2'], other: 'Queue' } })) // multi-select + free text
  const r = await p
  assert.deepEqual(r, { behavior: 'allow', updatedInput: { ...QS, answers: { 'Which database?': 'SQLite', 'Extras?': 'Auth, Cache, Queue' } } })
  assert.equal(x.ctx.tx.get(c.entryId)!.body.kind === 'widget' && (x.ctx.tx.get(c.entryId)!.body as { state: string }).state, 'done')
  assert.equal(x.rec.state, 'running')
  assert.equal(x.rec.waiting, undefined)
  assert.deepEqual(x.audit().map((a) => [a.toolName, a.decision, a.decidedBy]), [['AskUserQuestion', 'allow', 'owner']])
})

t('a bad answer is rejected and the question keeps waiting; dismiss denies', async (x) => {
  const p = x.ask('AskUserQuestion', QS)
  const c = await card(x)
  await assert.rejects(runWidgetAction(x.ctx, c.entryId, 'answer', answers({ q1: { options: ['o1', 'o2'] } })), /Pick one option|Answer/)
  assert.equal(x.rec.state, 'waiting')
  await runWidgetAction(x.ctx, c.entryId, 'dismiss')
  const r = await p
  assert.equal(r.behavior, 'deny')
  assert.match((r as { message: string }).message, /dismissed/)
  assert.deepEqual(x.audit().map((a) => [a.decision, a.decidedBy]), [['deny', 'owner']])
  assert.equal(x.rec.state, 'running')
})

t('an unattended question expires after the TTL and denies with an assume-and-say-so message', async (x) => {
  x.ctx.approvals.ttlMs = 30
  const r = await x.ask('AskUserQuestion', QS)
  assert.deepEqual(r, { behavior: 'deny', message: 'No answer in time; make a reasonable assumption and say so' })
  assert.deepEqual(x.audit().map((a) => [a.decision, a.decidedBy]), [['deny', 'timeout']])
  assert.equal((x.cards()[0]!.body as { state: string }).state, 'done')
}, { rec: { source: 'routine' } })

t('an aborted question denies and closes its card', async (x) => {
  const ac = new AbortController()
  const p = x.ask('AskUserQuestion', QS, ac.signal)
  const c = await card(x)
  ac.abort()
  assert.equal((await p).behavior, 'deny')
  assert.equal((x.ctx.tx.get(c.entryId)!.body as { state: string }).state, 'done')
})

t('a malformed AskUserQuestion is denied, not crashed', async (x) => {
  const r = await x.ask('AskUserQuestion', { questions: [{ question: 'Only one option?', options: [{ label: 'x' }] }] })
  assert.equal(r.behavior, 'deny')
  assert.equal(x.cards().length, 0)
})

t('Always allow for this session: the card offers it, the second call is allowed silently and audited as session', async (x) => {
  const p = x.ask('Bash', { command: 'pnpm test' })
  await waitFor(() => !!x.rec.waiting)
  assert.equal(x.rec.waiting!.kind, 'approval')
  x.ctx.approvals.resolve(x.rec.waiting!.approvalId!, 'always')
  assert.equal((await p).behavior, 'allow')
  assert.deepEqual(x.rec.allow, ['Bash:pnpm test'])
  assert.deepEqual((await x.ask('Bash', { command: 'pnpm test --silent' })).behavior, 'allow') // same program + subcommand
  const other = x.ask('Bash', { command: 'pnpm publish' }) // a different subcommand is a different key
  await waitFor(() => !!x.rec.waiting)
  x.ctx.approvals.resolve(x.rec.waiting!.approvalId!, 'deny')
  assert.equal((await other).behavior, 'deny')
  assert.deepEqual(x.audit().map((a) => [a.decision, a.decidedBy]), [['allow', 'owner'], ['allow', 'session'], ['deny', 'owner']])
  assert.deepEqual(sessions(x.ctx).get(x.rec.id)!.allow, ['Bash:pnpm test']) // persisted
})

t('a force push ignores the session allow list and always goes to the owner, with no Always button', async (x) => {
  x.rec.allow = ['Bash:git push']
  const p = x.ask('Bash', { command: 'git push --force origin main' })
  await waitFor(() => !!x.rec.waiting)
  const entry = x.ctx.tx.page(x.agentId, undefined, 50).find((e) => e.body.kind === 'approval')!
  assert.equal((entry.body as { remember?: string }).remember, undefined)
  x.ctx.approvals.resolve(x.rec.waiting!.approvalId!, 'deny')
  assert.equal((await p).behavior, 'deny')
})

test('allowKeys: per segment, wrappers and substitutions are never remembered', () => {
  assert.deepEqual(allowKeys('Edit', {}), ['Edit'])
  assert.deepEqual(allowKeys('Bash', { command: 'git status && pnpm -r test | tail' }), ['Bash:git status', 'Bash:pnpm test', 'Bash:tail'])
  assert.deepEqual(allowKeys('Bash', { command: 'FOO=1 make build' }), ['Bash:make build'])
  for (const c of ['sudo rm x', 'sh -c "ls"', 'ls $(whoami)', 'ls `x`', 'echo a > f', 'sleep 9 &', 'xargs rm']) assert.deepEqual(allowKeys('Bash', { command: c }), [], c)
  assert.deepEqual(allowKeys('ExitPlanMode', { plan: 'x' }), [])
})

t('ExitPlanMode is an owner card titled approve plan with the plan as detail and no Always button', async (x) => {
  const p = x.ask('ExitPlanMode', { plan: '1. add route\n2. test' })
  await waitFor(() => !!x.rec.waiting)
  const e = x.ctx.tx.page(x.agentId, undefined, 50).find((e) => e.body.kind === 'approval')!.body as { title: string; detail: string; remember?: string }
  assert.deepEqual([e.title, e.detail, e.remember], ['Claude Code: approve plan', '1. add route\n2. test', undefined])
  assert.match(x.pushes[0]!.title!, /plan/)
  x.ctx.approvals.resolve(x.rec.waiting!.approvalId!, 'allow-once')
  assert.equal((await p).behavior, 'allow')
}, { perms: { agentDecides: true } }) // the Bot never approves its own plan

t('agentDecides: rules allow, rules deny, the judge allows a gray call, and a judge ask goes to the owner; all audited as bot', async (x) => {
  const orig = policyEnv.judge
  let verdict: 'allow' | 'ask' = 'allow'
  policyEnv.judge = async () => ({ decision: verdict, reason: 'judged' })
  try {
    assert.equal((await x.ask('Bash', { command: 'pnpm test' })).behavior, 'allow')
    const d = await x.ask('Bash', { command: 'rm -rf ~' })
    assert.equal(d.behavior, 'deny')
    assert.equal((await x.ask('Bash', { command: 'python3 gen.py' })).behavior, 'allow') // gray -> judge
    verdict = 'ask'
    const p = x.ask('Bash', { command: 'python3 other.py' })
    await waitFor(() => !!x.rec.waiting)
    x.ctx.approvals.resolve(x.rec.waiting!.approvalId!, 'allow-once')
    assert.equal((await p).behavior, 'allow')
    assert.deepEqual(x.audit().map((a) => [a.decision, a.decidedBy]), [['allow', 'bot'], ['deny', 'bot'], ['allow', 'bot'], ['allow', 'owner']])
  } finally { policyEnv.judge = orig }
}, { perms: { agentDecides: true } })

t('the unattended approval expiry is audited as timeout', async (x) => {
  x.ctx.approvals.ttlMs = 30
  const r = await x.ask('Bash', { command: 'make deploy' })
  assert.equal(r.behavior, 'deny')
  assert.deepEqual(x.audit().map((a) => [a.decision, a.decidedBy]), [['deny', 'timeout']])
}, { rec: { source: 'routine' } })

// ---- restart ----
function restarted(name: string, fn: (x: X, fake: ReturnType<typeof installFake>) => Promise<void>, rec: Partial<Rec>): void {
  t(name, async (x) => {
    setup(x.ctx, x.root, { permissions: perms() })
    const fake = installFake([[init('sdk-9'), { wait: new Promise<void>(() => {}) }]])
    try { await fn(x, fake) } finally { for (const f of fake.fakes) f.close(); fake.restore() }
  }, { rec: { live: true, state: 'waiting', sdkSessionId: 'sdk-9', startedAt: 1, ...rec } })
}

restarted('restart: a session waiting on an approval gets a resume card; Approve resumes the session with the owner decision', async (x, fake) => {
  recoverSessions(x.ctx)
  const rec = sessions(x.ctx).get(x.rec.id)!
  assert.equal(rec.live, false)
  const c = await card(x)
  assert.deepEqual([rec.waiting?.kind, rec.waiting?.entryId], ['resume', c.entryId])
  assert.match((c.body.data as { title: string }).title, /^Before Boathouse restarted, Bash was waiting for you/)
  await runWidgetAction(x.ctx, c.entryId, 'answer', answers({ decision: { options: ['approve'] } }))
  await waitFor(() => fake.fakes.length === 1)
  const sent = fake.fakes[0]!.pushed.map((m) => (m.message as { content: string }).content).join('\n')
  assert.match(sent, /The owner approved "Bash" while Boathouse was restarting\. Run it now and continue/)
  assert.equal(sessions(x.ctx).get(x.rec.id)!.waiting, undefined)
  assert.deepEqual(x.audit().map((a) => [a.toolName, a.decision, a.decidedBy, a.restart]), [['Bash', 'allow', 'owner', true]])
}, { waiting: { kind: 'approval', approvalId: 'gone', title: 'Claude Code: Bash', toolName: 'Bash', detail: 'make deploy' } })

restarted('restart: Deny resumes with a continue-without-it prompt', async (x, fake) => {
  recoverSessions(x.ctx)
  const c = await card(x)
  await runWidgetAction(x.ctx, c.entryId, 'answer', answers({ decision: { options: ['deny'] } }))
  await waitFor(() => fake.fakes.length === 1)
  assert.match(fake.fakes[0]!.pushed.map((m) => (m.message as { content: string }).content).join('\n'), /The owner denied "Bash"\. Continue without it/)
  assert.deepEqual(x.audit().map((a) => [a.decision, a.restart]), [['deny', true]])
}, { waiting: { kind: 'approval', approvalId: 'gone', title: 'Claude Code: Bash', toolName: 'Bash' } })

restarted('restart: a question card stays active across the restart and its answer resumes the session with the answers', async (x, fake) => {
  const e = x.ctx.tx.add(x.agentId, x.ctx.agents.get(x.agentId)!.currentSessionId, {
    kind: 'widget', pluginId: 'claude-code', type: 'claude-code.questions', state: 'active', fallback: 'q',
    data: { title: 'Claude Code: DB', sessionId: x.rec.id, questions: [{ id: 'q1', question: 'Which database?', options: [{ id: 'o1', label: 'Postgres' }, { id: 'o2', label: 'SQLite' }], multi: false }] },
  })
  x.rec.waiting = { kind: 'question', entryId: e.entryId, title: 'Claude Code: DB' }
  sessions(x.ctx).put(x.rec)
  recoverSessions(x.ctx)
  assert.equal(sessions(x.ctx).get(x.rec.id)!.waiting?.entryId, e.entryId)
  assert.equal((x.ctx.tx.get(e.entryId)!.body as { state: string }).state, 'active')
  await runWidgetAction(x.ctx, e.entryId, 'answer', answers({ q1: { options: ['o2'] } }))
  await waitFor(() => fake.fakes.length === 1)
  assert.match(fake.fakes[0]!.pushed.map((m) => (m.message as { content: string }).content).join('\n'), /Which database\?: SQLite/)
  assert.equal(sessions(x.ctx).get(x.rec.id)!.waiting, undefined)
}, {})

