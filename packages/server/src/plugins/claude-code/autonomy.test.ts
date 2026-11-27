import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CODE_PERMISSIONS } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { ntfyNotifier } from '../notify/push.js'
import { newRec, setup } from './fakesdk.js'
import plugin from './index.js'
import { tune } from './codenotify.js'
import { deliver, save } from './runner.js'
import { config, DEFAULT_CONFIG, migrateAutoPermissions, saveConfig, type Rec } from './store.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('C1: coding permissions default to auto; a stored ask becomes auto once, and a later owner choice of ask survives the next boot', () => {
  assert.equal(DEFAULT_CODE_PERMISSIONS.mode, 'auto')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin])
  try {
    assert.equal(config(ctx).permissions.mode, 'auto')
    saveConfig(ctx, { ...DEFAULT_CONFIG, permissions: { ...DEFAULT_CODE_PERMISSIONS, mode: 'ask' } }) // what every old save stored
    assert.equal(config(ctx).permissions.mode, 'ask')
    migrateAutoPermissions(ctx)
    assert.equal(config(ctx).permissions.mode, 'auto')
    saveConfig(ctx, { ...config(ctx), permissions: { ...config(ctx).permissions, mode: 'ask' } }) // the owner picks Ask
    migrateAutoPermissions(ctx) // second boot
    assert.equal(config(ctx).permissions.mode, 'ask')
  } finally { cleanup() }
})

/** A Bot-started session (the home Bot's chat) with the wake spied: nothing may start a real Bot turn. */
function h(name: string, fn: (x: { ctx: Ctx; sent: Record<string, unknown>[]; agentId: string; mk(over: Partial<Rec>): Rec }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin])
    const prevMs = tune.ms, prevGap = tune.gapMs, prevPush = ntfyNotifier.push
    tune.ms = 15; tune.gapMs = 0
    ntfyNotifier.push = (async () => 'sent') as typeof ntfyNotifier.push
    setup(ctx, process.cwd())
    const sent: Record<string, unknown>[] = []
    ctx.loop.sendPrompt = (async (r: Record<string, unknown>) => void sent.push(r)) as never
    const agentId = ctx.agents.ensureMain().id
    try { await fn({ ctx, sent, agentId, mk: (over) => { const r = newRec(agentId, process.cwd(), { origin: 'agent', source: 'agent', state: 'running', live: true, ...over }); save(ctx, r, true); return r } }) } finally { tune.ms = prevMs; tune.gapMs = prevGap; ntfyNotifier.push = prevPush; cleanup() }
  })
}

h('D1: a question is on its card only: no "Needs you" message and no Bot relay turn', async ({ ctx, sent, mk }) => {
  const r = mk({})
  Object.assign(r, { state: 'waiting', waiting: { kind: 'question', entryId: 'e1', title: 'Which db?' } }); save(ctx, r, true)
  await sleep(120)
  assert.equal(ctx.inbox.get(`code:${r.id}`), undefined)
  assert.equal(sent.length, 0)
})

h('D1: an approval and a plan are on their card only too', async ({ ctx, sent, mk }) => {
  for (const toolName of ['Bash', 'ExitPlanMode']) {
    const r = mk({})
    Object.assign(r, { state: 'waiting', waiting: { kind: 'approval', approvalId: `a-${toolName}`, toolName, title: 'x' } }); save(ctx, r, true)
    await sleep(120)
    assert.equal(ctx.inbox.get(`code:${r.id}`), undefined, toolName)
  }
  assert.equal(sent.length, 0)
})

h('D1: an ask with no card of its own (a terminal prompt) keeps the "Needs you" message and the one Bot relay', async ({ ctx, sent, mk }) => {
  const r = mk({})
  Object.assign(r, { state: 'waiting', waiting: { kind: 'approval', title: 'Trust this folder?' } }); save(ctx, r, true)
  await sleep(120)
  assert.ok(ctx.inbox.get(`code:${r.id}`))
  assert.equal(sent.length, 1)
})

h('D2: a clean finish is said once (one notice in the chat) and wakes no Bot turn; a failure still wakes it', async ({ ctx, sent, agentId, mk }) => {
  const r = mk({ state: 'idle', live: false, result: { at: 1, branch: 'b', commitsAhead: 1, dirty: false, message: 'all done' } as Rec['result'] })
  const notices = () => ctx.tx.page(agentId, undefined, 50, ctx.agents.get(agentId)!.currentSessionId).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
  deliver(ctx, r, 'finished and was closed; code message continues it') // how an agent-run session ends
  assert.equal(notices().length, 1)
  assert.equal(sent.length, 0)
  assert.equal(ctx.suggestions.pendingNotices(agentId).length, 1, 'the Bot still learns of it on its next turn, with no worker text')
  deliver(ctx, r, 'failed: boom')
  assert.equal(sent.length, 1)
})
