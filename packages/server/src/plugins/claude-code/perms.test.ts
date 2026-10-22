import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import type { Surface } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { ntfyNotifier } from '../notify/push.js'
import { newRec } from './fakesdk.js'
import { canUseToolFor, detailOf, surfaceFor } from './perms.js'
import { events, sessions, type Rec } from './store.js'

type Push = { agentId: string; title?: string; message: string; urgent?: boolean; click?: string }
interface X { ctx: Ctx; rec: Rec; agentId: string; pushes: Push[]; use(tool: string, input: Record<string, unknown>, o?: { suggestions?: unknown[]; signal?: AbortSignal }): Promise<PermissionResult>; approvals(): { body: Record<string, unknown> }[] }

function t(name: string, fn: (x: X) => Promise<void>, over: Partial<Rec> = {}): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    const agentId = ctx.agents.ensureMain().id
    const rec = newRec(agentId, '/tmp', { state: 'running', live: true, ...over })
    sessions(ctx).put(rec)
    const pushes: Push[] = []
    const orig = ntfyNotifier.push
    ntfyNotifier.push = (async (_c: Ctx, id: string, m: Omit<Push, 'agentId'>) => (pushes.push({ agentId: id, ...m }), 'sent')) as never
    const cb = canUseToolFor(ctx, rec)
    try {
      await fn({
        ctx, rec, agentId, pushes,
        use: (tool, input, o = {}) => cb(tool, input, { signal: o.signal ?? new AbortController().signal, title: `Claude wants to use ${tool}`, displayName: tool, suggestions: o.suggestions as never, toolUseID: 'tu1', requestId: 'req1' }) as Promise<PermissionResult>,
        approvals: () => ctx.tx.page(agentId, undefined, 100).filter((e) => e.body.kind === 'approval') as never,
      })
    } finally {
      ntfyNotifier.push = orig
      cleanup()
    }
  })
}
const pending = (x: X) => waitFor(() => !!x.rec.waiting).then(() => x.rec.waiting!.approvalId)

test('surface map', () => {
  const want: Record<string, Surface> = {
    Bash: 'host_shell', Edit: 'host_write', Write: 'host_write', MultiEdit: 'host_write', NotebookEdit: 'host_write',
    Read: 'host_read', Glob: 'host_read', Grep: 'host_read', LS: 'host_read', WebFetch: 'outbound', WebSearch: 'outbound',
    Agent: 'subagent', Task: 'subagent', mcp__github__create_issue: 'host_shell', Whatever: 'host_shell',
  }
  for (const [tool, s] of Object.entries(want)) assert.equal(surfaceFor(tool), s, tool)
})

test('detailOf: command, path with excerpts, url, capped JSON', () => {
  assert.equal(detailOf('Bash', { command: 'ls -la' }), 'ls -la')
  assert.equal(detailOf('Edit', { file_path: '/a/b.ts', old_string: 'x', new_string: 'y' }), '/a/b.ts\n- x\n+ y')
  assert.ok(detailOf('Edit', { file_path: '/a/b.ts', old_string: 'o'.repeat(900), new_string: 'n' }).length < 300)
  assert.equal(detailOf('WebFetch', { url: 'https://x.dev' }), 'https://x.dev')
  assert.ok(detailOf('mcp__x__y', { a: 'z'.repeat(9000) }).length < 4200)
})

t('an ask creates an approval card in the owning Bot chat, an inbox item and one urgent ntfy ping', async (x) => {
  const p = x.use('Bash', { command: 'echo hunter2 && make deploy' })
  const id = await pending(x)
  assert.equal(x.rec.state, 'waiting')
  const cards = x.approvals()
  assert.equal(cards.length, 1)
  assert.equal(cards[0]!.body.surface, 'host_shell')
  assert.equal(cards[0]!.body.status, 'pending')
  assert.equal(cards[0]!.body.title, 'Claude Code: Bash')
  assert.equal(cards[0]!.body.detail, 'echo hunter2 && make deploy')
  assert.ok(x.ctx.inbox.list().some((i) => i.id === `approval:${id}`))
  assert.equal(x.pushes.length, 1)
  assert.doesNotMatch(JSON.stringify(x.pushes[0]), /hunter2|make deploy/)
  assert.deepEqual(x.pushes[0], { agentId: x.agentId, title: 'Claude Code needs approval', message: 'Claude Code: Bash needs your approval', urgent: true, click: `grokbot-clone://inbox/approval:${id}` })
  assert.ok(events(x.ctx, x.rec.id).some((e) => e.kind === 'note' && e.text === 'Waiting for approval: Bash'))
  x.ctx.approvals.resolve(id, 'deny')
  await p
})

t('allow-once resolves to allow with the input; the state returns to running', async (x) => {
  const input = { command: 'ls' }
  const p = x.use('Bash', input, { suggestions: [{ type: 'addRules' }] })
  const id = await pending(x)
  assert.equal(x.ctx.approvals.resolve(id, 'allow-once'), true)
  assert.deepEqual(await p, { behavior: 'allow', updatedInput: input })
  assert.equal(x.rec.state, 'running')
  assert.equal(x.rec.waiting, undefined)
  assert.ok(events(x.ctx, x.rec.id).some((e) => e.kind === 'note' && e.text === 'Approved: Bash'))
  assert.equal(x.ctx.agents.get(x.agentId)!.approvalModes?.host_shell, undefined)
})

t('Always flips the Bot mode and never returns updatedPermissions', async (x) => {
  const suggestions = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }], behavior: 'allow', destination: 'session' }]
  const p = x.use('Bash', { command: 'ls' }, { suggestions })
  x.ctx.approvals.resolve(await pending(x), 'always')
  assert.deepEqual(await p, { behavior: 'allow', updatedInput: { command: 'ls' } })
  assert.equal(x.ctx.settings.modeFor(x.ctx.agents.get(x.agentId)!, 'host_shell'), 'always-allow')
})

t('deny resolves to deny with the reason', async (x) => {
  const p = x.use('Write', { file_path: '/a.ts', content: 'x' })
  assert.equal(x.approvals().length, 0)
  const id = await pending(x)
  assert.equal(x.approvals()[0]!.body.surface, 'host_write')
  x.ctx.approvals.resolve(id, 'deny')
  const r = await p
  assert.equal(r.behavior, 'deny')
  assert.match((r as { message: string }).message, /^The owner declined: Denied/)
  assert.equal(x.rec.state, 'running')
  assert.ok(events(x.ctx, x.rec.id).some((e) => e.kind === 'note' && e.text === 'Denied: Write'))
})

t('the owner replying in chat denies with the replied-in-chat message', async (x) => {
  const p = x.use('Bash', { command: 'rm -rf x' })
  await pending(x)
  assert.equal(x.ctx.approvals.steer(x.agentId, { id: 'm1', text: 'do something else' }), 1)
  const r = (await p) as { behavior: string; message: string }
  assert.equal(r.behavior, 'deny')
  assert.equal(r.message, 'The owner replied in chat instead; ask again if it still matters')
  assert.equal(x.rec.state, 'running')
})

t('a Bot whose surface is always-allow gets no card, no inbox item and no ping', async (x) => {
  x.ctx.agents.setMode(x.agentId, 'host_shell', 'always-allow')
  const r = await x.use('Bash', { command: 'ls' })
  assert.deepEqual(r, { behavior: 'allow', updatedInput: { command: 'ls' } })
  assert.equal(x.approvals().length, 0)
  assert.equal(x.ctx.inbox.list().length, 0)
  assert.equal(x.pushes.length, 0)
  assert.equal(x.rec.state, 'running')
})

t('a blocked surface denies without asking', async (x) => {
  x.ctx.agents.setMode(x.agentId, 'outbound', 'blocked')
  const r = await x.use('WebFetch', { url: 'https://example.com' })
  assert.equal(r.behavior, 'deny')
  assert.equal(x.pushes.length, 0)
})

t('an unattended session expires at the gate TTL and denies', async (x) => {
  x.ctx.approvals.ttlMs = 40
  const r = await x.use('Bash', { command: 'ls' })
  assert.equal(r.behavior, 'deny')
  assert.match((r as { message: string }).message, /expired/)
  assert.equal(x.rec.state, 'running')
}, { source: 'routine' })

t('aborting the session cancels the pending card', async (x) => {
  const ac = new AbortController()
  const p = x.use('Read', { file_path: '/etc/hosts' }, { signal: ac.signal })
  await pending(x)
  assert.equal(x.approvals()[0]!.body.surface, 'host_read')
  ac.abort()
  const r = (await p) as { behavior: string; message: string }
  assert.equal(r.behavior, 'deny')
  assert.match(r.message, /Cancelled/)
})

t('a deleted Bot denies', async (x) => {
  x.rec.agentId = 'gone'
  const r = await x.use('Bash', { command: 'ls' })
  assert.equal(r.behavior, 'deny')
})

t('two parallel asks: the state returns to running only after both resolve; waiting stays the latest', async (x) => {
  const p1 = x.use('Bash', { command: 'a' })
  const id1 = await pending(x)
  const p2 = x.use('Bash', { command: 'b' })
  await waitFor(() => x.rec.waiting?.approvalId !== id1)
  const id2 = x.rec.waiting!.approvalId
  x.ctx.approvals.resolve(id2, 'allow-once')
  await p2
  assert.equal(x.rec.state, 'waiting')
  assert.equal(x.rec.waiting?.approvalId, id1)
  x.ctx.approvals.resolve(id1, 'allow-once')
  await p1
  assert.equal(x.rec.state, 'running')
  assert.equal(x.rec.waiting, undefined)
})
