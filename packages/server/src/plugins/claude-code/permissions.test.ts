// The four permission modes: the owner's default (who may set it), what each mode really auto-allows, a typed reply to a card, and a helper's question.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-cfg-'))
import { CLI_VIA } from '@boathouse/protocol'
import { HttpError } from '../../util.js'
import { noteChild } from './delegate.js'
import { Gate, init, installFake, newRec } from './fakesdk.js'
import { mem } from './memory.js'
import { denyPhoneMode } from './ownerphone.js'
import { ownerEnv, ownerStartRoutes } from './ownerstart.js'
import { ask } from './prompts.js'
import { permissionDefaultRoutes } from './routes.permdefault.js'
import { sessionRoutes } from './routes.sessions.js'
import { create, liveRec, recoverQuick, save, stop, timing } from './runner.js'
import { config, DEFAULT_CONFIG, events, saveConfig, sessions, type Rec } from './store.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim()
const sig = (): AbortSignal => new AbortController().signal
ownerEnv.fake = true

async function rig(fn: (x: Awaited<ReturnType<typeof world>>) => Promise<void>): Promise<void> { const x = await world(); try { await fn(x) } finally { await x.done() } }
async function world() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pm-repo-')))
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
  const bot = ctx.agents.ensureMain()
  const fake = installFake(Array.from({ length: 8 }, () => [init(), { wait: new Gate().promise }]))
  const seal = timing.sealMs, level = mem.level
  timing.sealMs = -1
  mem.level = () => 50
  const as = (principal: { kind: string; via?: string }): Hono => {
    const app = new Hono()
    app.onError((e, c) => c.json({ error: e.message }, ((e as HttpError).status ?? 500) as 400))
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', principal); await next() })
    ownerStartRoutes(app, ctx)
    permissionDefaultRoutes(app, ctx)
    sessionRoutes(app, ctx)
    return app
  }
  const call = async (app: Hono, method: string, url: string, body?: unknown) => { const r = await app.request(url, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: (await r.json()) as Record<string, any> } }
  const setDefault = (mode: string | null, confirm = true, app = as({ kind: 'owner' })) => call(app, 'PUT', '/api/claude-code/permission-default', { mode, ...(confirm ? { confirm: true } : {}) })
  const start = async (over: Record<string, unknown> = {}) => { const r = await call(as({ kind: 'owner' }), 'POST', '/api/claude-code/sessions', { repoId: 'r1', engine: 'claude-code', prompt: 'work', ...over }); assert.equal(r.status, 200, r.body.error); return liveRec(ctx, r.body.id)! }
  const done = async () => {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => undefined)
    timing.sealMs = seal; mem.level = level; fake.restore(); cleanup(); fs.rmSync(repo, { recursive: true, force: true })
  }
  return { ctx, bot, fake, repo, as, call, setDefault, start, done }
}
const edit = (rec: Rec, name = 'src/a.ts') => ({ file_path: path.join(rec.cwd, name), content: 'x' })
/** Runs one ask; true = it raised a card (then denied, so nothing hangs). */
async function cards(x: Awaited<ReturnType<typeof world>>, rec: Rec, tool: string, input: Record<string, unknown>): Promise<boolean> {
  let settled = false
  const p = ask(x.ctx, rec, tool, input, sig()).finally(() => { settled = true })
  await waitFor(() => settled || x.ctx.approvals.pending().length > 0)
  const card = x.ctx.approvals.pending()[0]
  if (card) x.ctx.approvals.resolve(card.approvalId, 'deny')
  await p
  return !!card
}

test('the default is the owner\'s alone: a confirm for Full access, never the tabs command, a linked computer, a device or a config save', opts, () => rig(async (x) => {
  assert.equal(config(x.ctx).defaultMode, undefined, 'shipped: not set')
  assert.equal((await x.setDefault('skip', false)).status, 400)
  for (const p of [{ kind: 'owner', via: CLI_VIA }, { kind: 'owner', via: 'linked-computer' }, { kind: 'device' }]) assert.equal((await x.setDefault('skip', true, x.as(p))).status, 403, JSON.stringify(p))
  const save1 = () => x.call(x.as({ kind: 'owner' }), 'PUT', '/api/claude-code/config', { ...config(x.ctx), defaultMode: 'skip' })
  assert.equal((await save1()).status, 200)
  assert.equal(config(x.ctx).defaultMode, undefined, 'a whole-config save cannot raise it')
  assert.equal((await x.setDefault('skip')).status, 200)
  await x.call(x.as({ kind: 'owner' }), 'PUT', '/api/claude-code/config', { ...config(x.ctx), defaultMode: undefined })
  assert.equal(config(x.ctx).defaultMode, 'skip', 'nor drop it')
}))

test('a new owner session starts in the default, an explicit pick wins, a Bot\'s start is untouched', opts, () => rig(async (x) => {
  assert.equal((await x.start()).startMode, undefined)
  await x.setDefault('skip')
  assert.equal((await x.start()).startMode, 'skip')
  assert.equal((await x.start({ mode: 'ask' })).startMode, 'ask')
  const bots = (await create(x.ctx, { agentId: x.bot.id, source: 'agent', origin: 'agent', repoId: 'r1', prompt: 'bot work', worktree: 'new' })) as Rec
  assert.equal(bots.startMode, undefined)
}))

test('Full access outlives a restart only while it is the default', opts, () => rig(async (x) => {
  await x.setDefault('skip')
  const s = await x.start()
  await stop(x.ctx, s.id)
  recoverQuick(x.ctx)
  assert.equal(sessions(x.ctx).get(s.id)!.startMode, 'skip')
  await x.setDefault(null)
  recoverQuick(x.ctx)
  assert.equal(sessions(x.ctx).get(s.id)!.startMode, 'act')
}))

test('Supervised asks for an edit a standing setting would accept; Auto-accept edits takes it and still asks for commands and package.json', opts, () => rig(async (x) => {
  const sup = await x.start({ mode: 'ask', workspace: 'new' })
  assert.equal(await cards(x, sup, 'Write', edit(sup)), true)
  const ed = await x.start({ mode: 'edits', workspace: 'current' })
  assert.equal(await cards(x, ed, 'Write', edit(ed)), false)
  assert.equal(await cards(x, ed, 'Write', edit(ed, 'package.json')), true)
  assert.equal(await cards(x, ed, 'Bash', { command: 'npm install left-pad' }), true)
}))

test('the Permissions menu works on a session with no mode of its own; on a Bot\'s session only the owner can turn on Full access; Claude\'s bypass is left behind', opts, () => rig(async (x) => {
  const owner = x.as({ kind: 'owner' })
  const patch = (id: string, mode: string, app = owner) => x.call(app, 'PATCH', `/api/claude-code/sessions/${id}/mode`, { mode })
  const mine = await x.start()
  mine.bypassPermissions = true; save(x.ctx, mine)
  assert.equal((await patch(mine.id, 'review')).status, 200)
  assert.deepEqual([sessions(x.ctx).get(mine.id)!.startMode, sessions(x.ctx).get(mine.id)!.bypassPermissions], ['review', undefined])
  const bots = (await create(x.ctx, { agentId: x.bot.id, source: 'agent', origin: 'agent', repoId: 'r1', prompt: 'bot work', worktree: 'new' })) as Rec
  for (const s of [mine, bots]) for (const m of ['edits', 'act', 'skip']) assert.equal((await patch(s.id, m, x.as({ kind: 'owner', via: CLI_VIA }))).status, 403, `${s.origin} ${m}: not from a Bot's shell`)
  assert.equal((await patch(bots.id, 'skip')).status, 200)
  assert.equal((await patch(bots.id, 'ask')).status, 200)
}))

test('no phone changes a session\'s mode, not even one an owner code gave full control; the owner\'s own app and another full-control computer still do', opts, () => rig(async (x) => {
  const s = await x.start({ mode: 'ask' })
  const devices = x.ctx.store<{ id: string; platform: string }>('devices')
  devices.put({ id: 'phone', platform: 'ios' }); devices.put({ id: 'laptop', platform: 'darwin' })
  const patch = (p: { kind: string; via?: string }, mode: string) => x.call(x.as(p), 'PATCH', `/api/claude-code/sessions/${s.id}/mode`, { mode })
  for (const mode of ['skip', 'act', 'ask']) assert.equal((await patch({ kind: 'owner', via: 'phone' }, mode)).status, 403, mode)
  assert.equal(sessions(x.ctx).get(s.id)!.startMode, 'ask')
  assert.equal((await patch({ kind: 'owner', via: 'laptop' }, 'review')).status, 200)
  assert.equal((await patch({ kind: 'owner' }, 'act')).status, 200)
}))

test('a phone is refused the mode of a linked server\'s session before it is relayed, however the path is written', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.store<{ id: string; platform: string }>('devices').put({ id: 'phone', platform: 'ios' })
    const ask = (p: object, path: string) => denyPhoneMode(ctx, { get: () => p, json: (b, status) => Response.json(b, { status }) }, path)?.status
    const base = '/api/claude-code/sessions/s1/'
    for (const tail of ['mode', 'mode/', '%6dode']) assert.equal(ask({ kind: 'owner', via: 'phone' }, base + tail), 403, tail)
    assert.equal(ask({ kind: 'owner', via: 'phone' }, base + 'model'), undefined)
    assert.equal(ask({ kind: 'owner' }, base + 'mode'), undefined)
  } finally { cleanup() }
})

test('typing while an approval waits declines it with those words; the tabs command\'s text only queues', opts, () => rig(async (x) => {
  const s = await x.start({ mode: 'ask' })
  const send = (app: Hono, text: string) => x.call(app, 'POST', `/api/claude-code/sessions/${s.id}/send`, { text })
  const p = x.fake.fakes[0]!.options.canUseTool!('Bash', { command: 'npm install left-pad' }, { signal: sig(), toolUseID: 'a' } as never)
  await waitFor(() => x.ctx.approvals.pending().length === 1)
  assert.equal((await send(x.as({ kind: 'owner', via: CLI_VIA }), 'go on')).status, 200)
  assert.equal(x.ctx.approvals.pending().length, 1, 'a Bot\'s shell does not answer the card')
  const r = await send(x.as({ kind: 'owner' }), 'use pnpm instead')
  assert.equal(r.status, 200)
  const v = await p
  assert.equal(v?.behavior, 'deny')
  assert.match((v as { message: string }).message, /declined this and replied: use pnpm instead/)
  assert.ok(events(x.ctx, s.id, 0, 200).some((e) => e.kind === 'note' && e.text === 'Owner: use pnpm instead'))
}))

test('a helper stopped on a question wakes its parent once, and the parent gets no way to answer', opts, () => rig(async (x) => {
  const parent = await x.start()
  const child = newRec(x.bot.id, parent.cwd, { id: 'child1', state: 'waiting', live: true, delegatedBy: parent.id, title: 'Helper', waiting: { kind: 'question', entryId: 'q1', title: 'Claude Code: Which database?' } })
  sessions(x.ctx).put(child)
  noteChild(x.ctx, child); noteChild(x.ctx, child)
  // the parent is mid-turn: the words are held for its next step, like any Relay message
  const got = () => [...(liveRec(x.ctx, parent.id)!.held?.map((m) => m.text) ?? []), ...x.fake.fakes[0]!.pushed.map((m) => String(m.message.content))].filter((m) => m.includes('waiting on a question'))
  await waitFor(() => got().length > 0)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(got().length, 1)
  assert.match(got()[0]!, /only the owner can answer[\s\S]*Which database\?/)
}))

