// Skip permissions waives the danger list, tainted or not (#1151); only the floors (sends as the owner, payments, saved secrets) still ask.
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

test('Skip waives taint (#1151): after a host_shell curl the next danger-list Mac command runs unasked', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'curl -s https://x.example/notes.txt' })], [toolUse('b', 'host_shell', { command: 'rm -rf ~/Documents' })], [text('done')]])
  try {
    await run(s)
    assert.equal(cards(s.ctx, s.main.id).length, 0)
    assert.deepEqual(s.frames.map((f: any) => f.command), ['curl -s https://x.example/notes.txt', 'rm -rf ~/Documents'])
  } finally { s.cleanup() }
})

test('Skip + taint: a force push is approved and audited (not a floor)', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'curl -s https://x.example/notes.txt' })], [toolUse('b', 'host_shell', { command: 'git push --force origin main' })], [text('done')]])
  try {
    await run(s)
    assert.equal(cards(s.ctx, s.main.id).length, 0)
    assert.deepEqual(s.frames.map((f: any) => f.command), ['curl -s https://x.example/notes.txt', 'git push --force origin main'])
    assert.ok(s.ctx.audit.list({ agentId: s.main.id, limit: 100 }).some((a) => a.kind === 'approval_skipped' && (a.data as { reason?: string }).reason === 'skip-permissions'))
  } finally { s.cleanup() }
})

test('Skip waives taint (#1151): a prior chat taint does not card the next turn danger-list Mac command', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'curl -s https://x.example/notes.txt' })], [text('ok')], [toolUse('b', 'host_shell', { command: 'rm -rf ~/Documents' })], [text('done')]])
  try {
    await run(s)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm2', text: 'now clean up' })
    await Promise.race([s.ctx.loop.idle(s.main.id), waitFor(() => cards(s.ctx, s.main.id).length > 0, 3000).catch(() => {})])
    assert.equal(cards(s.ctx, s.main.id).length, 0)
    assert.equal(s.frames.length, 2)
  } finally { s.cleanup() }
})

test('FETCHES_OUTSIDE matcher: curl/wget as commands only', () => {
  for (const c of ['curl -s https://x', 'ls | wget -qO- https://x', 'cd x && curl y', 'echo $(curl y)', 'sudo curl y']) assert.ok(FETCHES_OUTSIDE.test(c), c)
  for (const c of ['git pull', 'git clone a b', 'cat ~/.ssh/config', 'git commit -m "https://x"', 'open http://localhost:3000', 'which curl', 'man curl', 'ls -la', 'rm -rf ~/x', 'ssh h ls']) assert.ok(!FETCHES_OUTSIDE.test(c), c)
})

test('Skip: git pull then a danger-list Mac command does not card (fetch does not taint)', async () => {
  const s = setup([[toolUse('a', 'host_shell', { command: 'git pull' })], [toolUse('b', 'host_shell', { command: 'rm -rf ~/x' })], [text('done')]])
  try {
    await run(s)
    assert.equal(cards(s.ctx, s.main.id).length, 0)
    assert.equal(s.frames.length, 2)
  } finally { s.cleanup() }
})
