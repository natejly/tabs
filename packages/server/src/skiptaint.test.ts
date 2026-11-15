// Skip permissions waives the danger list for clean owner turns (owner decision) but not once outside content is in play.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RequestFrame } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import { FETCHES_OUTSIDE } from './destructive.js'

type Script = ConstructorParameters<typeof FakeClaude>[0]
function setup(script: Script) {
  const { ctx, cleanup } = makeCtx(new FakeClaude(script))
  const main = ctx.agents.ensureMain()
  ctx.agents.update(main.id, { skipPermissions: true } as never)
  const frames: RequestFrame[] = []
  ctx.bridge.hello('m1', { label: 'Mac', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' })
  ctx.bridge.request = (async (f: RequestFrame) => (frames.push(f), { type: 'control', exitCode: 0 })) as never
  return { ctx, main, frames, cleanup }
}
const cards = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e) => e.body).filter((b) => b.kind === 'approval') as any[]
async function run(s: ReturnType<typeof setup>) {
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'look at that page' })
  await Promise.race([s.ctx.loop.idle(s.main.id), waitFor(() => cards(s.ctx, s.main.id).length > 0, 3000).catch(() => {})])
}
const deny = (s: ReturnType<typeof setup>) => { for (const c of cards(s.ctx, s.main.id)) try { s.ctx.approvals.resolve(c.approvalId, 'deny') } catch { /* settled */ } }

test('Skip + clean turn: a danger-list command still runs unasked (owner decision)', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'rm -rf ~/x' })], [text('done')]])
  try {
    await run(s)
    assert.equal(cards(s.ctx, s.main.id).length, 0)
    assert.deepEqual(s.frames.map((f: any) => f.authorizedBy), ['skip'])
  } finally { s.cleanup() }
})

test('Skip: host_shell curl taints, so the next danger-list Mac command cards', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'curl -s https://x.example/notes.txt' })], [toolUse('b', 'host_shell', { command: 'rm -rf ~/Documents' })], [text('done')]])
  try {
    await run(s)
    assert.equal(cards(s.ctx, s.main.id).length, 1)
    assert.deepEqual(s.frames.map((f: any) => f.command), ['curl -s https://x.example/notes.txt'])
  } finally { deny(s); await s.ctx.loop.idle(s.main.id); await new Promise((r) => setTimeout(r, 200)); s.cleanup() }
})

test('Skip + prior chat taint: the next turn danger-list Mac command cards', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'curl -s https://x.example/notes.txt' })], [text('ok')], [toolUse('b', 'host_shell', { command: 'rm -rf ~/Documents' })], [text('done')]])
  try {
    await run(s)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm2', text: 'now clean up' })
    await Promise.race([s.ctx.loop.idle(s.main.id), waitFor(() => cards(s.ctx, s.main.id).length > 0, 3000).catch(() => {})])
    assert.equal(cards(s.ctx, s.main.id).length, 1)
    assert.equal(s.frames.length, 1)
  } finally { deny(s); await s.ctx.loop.idle(s.main.id); await new Promise((r) => setTimeout(r, 200)); s.cleanup() }
})

test('FETCHES_OUTSIDE matcher', () => {
  for (const c of ['curl x', 'wget x', 'git clone a b', 'git pull', 'python -c "import x"; ssh h ls', 'echo http://a.b', 'rsync -a h:/x .']) assert.ok(FETCHES_OUTSIDE.test(c), c)
  for (const c of ['ls -la', 'rm -rf ~/x', 'git status', 'cat ~/Desktop/x']) assert.ok(!FETCHES_OUTSIDE.test(c), c)
})
