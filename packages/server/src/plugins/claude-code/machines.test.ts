import assert from 'node:assert/strict'
import os from 'node:os'
import { test } from 'node:test'
import { CODE_LOCAL_MACHINE, type UcHelloRequest } from '@boathouse/protocol'
import { SPAWN_UNSUPPORTED } from '../../bridge.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { isServerMachine, machineView, listCodeMachines, machineLabel, resolveMachine, setLastMachine } from './machines.js'
import { pub, sessions, type Rec } from './store.js'

const caps = { shell: true, read: true, ls: true, upload: true, download: true } as const
const hello = (ctx: Ctx, id: string, label: string, o: { home?: boolean; spawn?: boolean; platform?: UcHelloRequest['platform'] } = {}) =>
  ctx.bridge.hello(id, { label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { ...caps, ...(o.spawn ? { spawn: true as const } : {}) }, platform: o.platform ?? 'darwin' }, !!o.home)
const offline = (ctx: Ctx, id: string) => ctx.bridge.machines.put({ ...ctx.bridge.machines.get(id)!, lastSeen: 0 })
const mk = () => makeCtx(new FakeClaude([]))

test('no paired computer: the server itself is the one choice', () => {
  const { ctx, cleanup } = mk()
  try {
    const r = listCodeMachines(ctx)
    assert.deepEqual(r.machines.map((m) => [m.id, m.label, m.server, m.canRun]), [[CODE_LOCAL_MACHINE, os.hostname(), true, true]])
    assert.equal(r.defaultId, CODE_LOCAL_MACHINE)
    assert.equal(isServerMachine(ctx, undefined), true)
    assert.equal(isServerMachine(ctx, ''), true)
  } finally { cleanup() }
})

test('a home daemon stands for the server; a paired Mac is listed with state and platform', () => {
  const { ctx, cleanup } = mk()
  try {
    hello(ctx, 'box', 'sliger-ubuntu', { home: true, platform: 'linux' })
    hello(ctx, 'mac', 'Nate MacBook Pro', { spawn: true })
    const r = listCodeMachines(ctx)
    assert.deepEqual(r.machines.map((m) => [m.label, m.platform, m.server, m.online, m.canRun, m.reason]), [['sliger-ubuntu', 'linux', true, true, true, undefined], ['Nate MacBook Pro', 'darwin', false, true, true, undefined]])
    assert.equal(r.defaultId, 'box')
    assert.equal(isServerMachine(ctx, 'box'), true)
    assert.equal(isServerMachine(ctx, 'mac'), false)
    assert.equal(machineLabel(ctx, 'mac'), 'Nate MacBook Pro')
    assert.equal(machineLabel(ctx, undefined), 'sliger-ubuntu')
    assert.equal(machineLabel(ctx, 'nope'), 'an unpaired computer')
  } finally { cleanup() }
})

test('offline and old-daemon computers are listed but disabled, each with its reason', () => {
  const { ctx, cleanup } = mk()
  try {
    hello(ctx, 'mac', 'Nate MacBook Pro', { spawn: true })
    hello(ctx, 'old', 'Old Mac') // no spawn capability
    hello(ctx, 'gone', 'Work PC', { spawn: true, platform: 'win32' })
    offline(ctx, 'gone')
    const by = Object.fromEntries(listCodeMachines(ctx).machines.map((m) => [m.id, m]))
    assert.equal(by.mac!.canRun, true)
    assert.deepEqual([by.old!.canRun, by.old!.reason], [false, SPAWN_UNSUPPORTED])
    assert.deepEqual([by.gone!.canRun, by.gone!.online, by.gone!.reason], [false, false, 'Work PC is offline'])
    assert.throws(() => resolveMachine(ctx, 'old'), /too old/)
    assert.throws(() => resolveMachine(ctx, 'gone'), /Work PC is offline/)
    assert.throws(() => resolveMachine(ctx, 'nope'), /not paired/)
  } finally { cleanup() }
})

test('the last choice is remembered; a stale one falls back to the server', () => {
  const { ctx, cleanup } = mk()
  try {
    hello(ctx, 'box', 'sliger-ubuntu', { home: true, platform: 'linux' })
    hello(ctx, 'mac', 'Nate MacBook Pro', { spawn: true })
    assert.equal(resolveMachine(ctx).id, 'box')
    setLastMachine(ctx, 'mac')
    assert.equal(listCodeMachines(ctx).defaultId, 'mac')
    assert.equal(resolveMachine(ctx).id, 'mac')
    assert.equal(resolveMachine(ctx, 'box').id, 'box') // an explicit pick wins
    offline(ctx, 'mac')
    assert.equal(listCodeMachines(ctx).defaultId, 'box')
    assert.equal(resolveMachine(ctx).id, 'box') // never fails for a default nobody just chose
    assert.equal(resolveMachine(ctx, CODE_LOCAL_MACHINE).id, 'box') // 'local' names the server whichever way it is paired
  } finally { cleanup() }
})

test('an old record without a machine reads as the server machine; a remote one keeps its own name', () => {
  const { ctx, cleanup } = mk()
  try {
    hello(ctx, 'box', 'sliger-ubuntu', { home: true, platform: 'linux' })
    hello(ctx, 'mac', 'Nate MacBook Pro', { spawn: true })
    const base: Rec = { id: 's1', agentId: 'a', repoId: 'r1', cwd: '/x', title: 't', prompt: 'p', source: 'user', state: 'stopped', live: false, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1 }
    sessions(ctx).put(base)
    sessions(ctx).put({ ...base, id: 's2', machineId: 'mac', remote: true })
    const old = pub(sessions(ctx).get('s1')!, machineView(ctx))
    assert.deepEqual([old.machineId, old.machineLabel], ['box', 'sliger-ubuntu'])
    const rem = pub(sessions(ctx).get('s2')!, machineView(ctx))
    assert.deepEqual([rem.machineId, rem.machineLabel], ['mac', 'Nate MacBook Pro'])
    assert.equal(pub(sessions(ctx).get('s1')!).machineId, undefined) // pub without ctx adds nothing
  } finally { cleanup() }
})
