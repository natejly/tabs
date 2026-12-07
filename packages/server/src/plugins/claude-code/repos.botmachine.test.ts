import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { CODE_LOCAL_MACHINE, type RequestFrame, type ResponseFrame } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { codeContext, resolveBotRepo } from './repos.js'
import { setLastMachine } from './machines.js'
import { DEFAULT_CONFIG, saveConfig } from './store.js'

const caps = { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } as const
const THESIS = '/Users/nate/Desktop/Thesis'

/** The server's own disk, a Mac that has THESIS (and, with `both`, the same path on the server) and a Linux box (labelled e2e-linux-box, never a real hostname: the server's own row is os.hostname()) the owner last picked that has nothing. */
function world(o: { both?: boolean } = {}) {
  const m = makeCtx(new FakeClaude([]))
  for (const [id, label, platform] of [['mac', 'Nate MacBook Pro', 'darwin'], ['sliger', 'e2e-linux-box', 'linux']] as const) m.ctx.bridge.hello(id, { label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform }, false)
  setLastMachine(m.ctx, 'sliger') // the owner's dropdown: must never bind a Bot
  const asked: string[] = []
  m.ctx.bridge.request = async (frame: RequestFrame, r: { machineId?: string; onFrame?: (f: ResponseFrame) => void }) => {
    const rid = (frame as { requestId: string }).requestId
    if (frame.type !== 'exec') throw new Error('unexpected frame')
    asked.push(`${r.machineId}:${frame.command}`)
    const out = (s: string, code = 0): ResponseFrame => { r.onFrame?.({ type: 'client', requestId: rid, stream: 'stdout', chunk: s }); return { type: 'control', requestId: rid, event: 'exit', exitCode: code } }
    if (r.machineId === 'mac' && (frame.command.startsWith(`test -e '${THESIS}/.git'`) || frame.command === `test -d '${THESIS}'`)) return out('')
    return out('', 1)
  }
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-'))) // outside the test data root, which the secret-folder rule refuses
  execFileSync('git', ['init', '-q', dir])
  return { ...m, asked, dir, bot: m.ctx.agents.ensureMain() }
}

test('explicit machine wins and is validated like the host tools', async () => {
  const { ctx, bot, cleanup } = world()
  try {
    const r = await resolveBotRepo(ctx, bot, THESIS, 'Nate MacBook Pro')
    assert.deepEqual('unapproved' in r && [r.unapproved.path, r.machine], [THESIS, 'mac'])
    await assert.rejects(resolveBotRepo(ctx, bot, THESIS, 'nope'), /No paired computer is called "nope"/)
  } finally { cleanup() }
})

test('a path only on the Mac runs on the Mac although the owner picked sliger', async () => {
  const { ctx, bot, cleanup } = world()
  try {
    const r = await resolveBotRepo(ctx, bot, THESIS)
    assert.deepEqual('unapproved' in r && [r.unapproved.path, r.machine], [THESIS, 'mac'])
  } finally { cleanup() }
})

test('a repo name approved on another computer resolves there', async () => {
  const { ctx, bot, cleanup } = world()
  try {
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'thesis', label: 'Thesis', path: THESIS, machineId: 'mac', base: 'main' }] })
    const r = await resolveBotRepo(ctx, bot, 'thesis')
    assert.deepEqual('repo' in r && [r.repo.id, r.machine], ['thesis', 'mac'])
    const p = await resolveBotRepo(ctx, bot, THESIS) // approved path: no daemon needed to know whose it is
    assert.equal('repo' in p && p.repo.machineId, 'mac')
  } finally { cleanup() }
})

test('a path on several computers goes to the cloud one (the server)', async () => {
  const { ctx, bot, dir, cleanup } = world()
  try {
    ctx.bridge.request = ((orig) => async (f: RequestFrame, r: { machineId?: string; timeoutMs: number; onFrame?: (x: ResponseFrame) => void }) => {
      const rid = (f as { requestId: string }).requestId
      return f.type === 'exec' && (f.command.startsWith(`test -e '${dir}/.git'`) || f.command === `test -d '${dir}'`) && r.machineId === 'mac' ? ({ type: 'control', requestId: rid, event: 'exit', exitCode: 0 } as ResponseFrame) : orig(f, r)
    })(ctx.bridge.request) as typeof ctx.bridge.request
    const r = await resolveBotRepo(ctx, bot, dir)
    assert.ok('unapproved' in r)
    assert.equal(r.machine, CODE_LOCAL_MACHINE)
  } finally { cleanup() }
})

test('a path on no computer is a plain error naming the ones checked; an offline one is listed as not checked', async () => {
  const { ctx, bot, cleanup } = world()
  try {
    ctx.bridge.machines.put({ ...ctx.bridge.machines.get('sliger')!, lastSeen: 0 })
    const r = await resolveBotRepo(ctx, bot, '/nowhere/x')
    assert.ok('ask' in r)
    assert.match(r.ask, /Nate MacBook Pro: no folder at that path/) // what each computer answered, not just who was asked
    assert.match(r.ask, /^e2e-linux-box is offline, so \/nowhere\/x couldn't be checked there/) // said first, before what the others answered
    await assert.rejects(resolveBotRepo(ctx, bot, THESIS, 'e2e-linux-box'), /offline/)
  } finally { cleanup() }
})

test('the Mac being offline is the first thing the error says, for a path and a name', async () => {
  const { ctx, bot, root, cleanup } = world()
  const prevHome = process.env.HOME
  process.env.HOME = fs.mkdtempSync(path.join(root, 'home-')) // the server's own home must not hold a Thesis
  try {
    ctx.bridge.machines.put({ ...ctx.bridge.machines.get('mac')!, lastSeen: 0 })
    const r = await resolveBotRepo(ctx, bot, '~/Desktop/Thesis')
    assert.ok('ask' in r)
    assert.match(r.ask, /^Nate MacBook Pro is offline, so ~\/Desktop\/Thesis couldn't be checked there\./)
    assert.match(r.ask, /e2e-linux-box: no folder/)
    const n = await resolveBotRepo(ctx, bot, 'Thesis-zz')
    assert.ok('ask' in n)
    assert.match(n.ask, /^Nate MacBook Pro is offline, so Thesis-zz couldn't be checked there\./)
  } finally { if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome; cleanup() }
})

test('a name that matches nothing is looked for on every computer and answered per computer', async () => {
  const { ctx, bot, cleanup } = world()
  try {
    const r = await resolveBotRepo(ctx, bot, 'nothing-here')
    assert.ok('ask' in r)
    assert.match(r.ask, /Nate MacBook Pro: .*No repo called "nothing-here"/)
    assert.match(r.ask, /e2e-linux-box: .*No repo called/)
  } finally { cleanup() }
})

test('the Bot context lists each computer and says sessions follow the repo', () => {
  const { ctx, bot, cleanup } = world()
  try {
    const c = codeContext(ctx, bot.id)!
    assert.match(c, /Nate MacBook Pro \(can run coding sessions\)/)
    assert.match(c, /never the owner's Run on dropdown/)
  } finally { cleanup() }
})

test('~ is expanded on each computer: only the Mac has ~/Desktop/Thesis, so the session path is the Mac home', async () => {
  const { ctx, bot, root, cleanup } = world()
  const prevHome = process.env.HOME
  process.env.HOME = fs.mkdtempSync(path.join(root, 'home-')) // the server's own home has no Thesis, whatever this machine's real one holds
  try {
    const homes: Record<string, string> = { mac: '/Users/x', sliger: '/home/y' }
    ctx.bridge.request = (async (f: RequestFrame, r: { machineId?: string; onFrame?: (x: ResponseFrame) => void }) => {
      const rid = (f as { requestId: string }).requestId
      if (f.type !== 'exec') throw new Error('unexpected frame')
      const out = (s: string, code = 0): ResponseFrame => { r.onFrame?.({ type: 'client', requestId: rid, stream: 'stdout', chunk: s }); return { type: 'control', requestId: rid, event: 'exit', exitCode: code } }
      if (f.command.includes('printf %s "$HOME"')) return out(homes[r.machineId!] ?? '')
      return out('', r.machineId === 'mac' && (f.command.startsWith(`test -e '/Users/x/Desktop/Thesis/.git'`) || f.command === `test -d '/Users/x/Desktop/Thesis'`) ? 0 : 1)
    }) as unknown as typeof ctx.bridge.request
    const r = await resolveBotRepo(ctx, bot, '~/Desktop/Thesis')
    assert.deepEqual('unapproved' in r && [r.unapproved.path, r.machine], ['/Users/x/Desktop/Thesis', 'mac'])
    const e = await resolveBotRepo(ctx, bot, '~/Desktop/Thesis', 'Nate MacBook Pro')
    assert.equal('unapproved' in e && e.unapproved.path, '/Users/x/Desktop/Thesis')
  } finally { if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome; cleanup() }
})
