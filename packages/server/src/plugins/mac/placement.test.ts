import { collectNotices } from '../../notices.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Platform, RequestFrame } from '@tabs/protocol'
import { LEGACY_PLUGINS } from '../builtin.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { computersNow } from './computers.js'
import { hostTools } from './tools.js'

const tool = (name: string) => hostTools.find((t) => t.name === name)!
const CAPS = { shell: true, read: true, ls: true, upload: true, download: true }

/** sliger = the server's own Linux computer (home, headless daemon); mbp = a paired Mac with the Tabs app open; mini = a second Mac, no app. */
function setup() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const hello = (id: string, label: string, platform: Platform, o: { home?: boolean; app?: boolean } = {}) =>
    ctx.bridge.hello(id, { label, localRoot: '/', supervised: !!o.app, localToolPermission: 'always', capabilities: { ...CAPS, ...(o.app ? { app: true as const } : {}) } as never, platform }, !!o.home)
  hello('sliger', 'sliger-ubuntu', 'linux', { home: true })
  hello('mbp', "Nate's MacBook", 'darwin', { app: true })
  hello('mini', 'Mac mini', 'darwin')
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  const c = (source = 'user', over: Record<string, unknown> = {}) => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: 's', mSessionId: 's' }, turn: { quiet: false, source }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {}, ...over }) as never as ToolCtx & Parameters<NonNullable<ReturnType<typeof tool>['prepare']>>[1]
  const prep = (i: Record<string, unknown>, source = 'user', a = agent) => tool('host_shell').prepare!(i, { ...c(source), t: { agent: a, tAgentId: a.id, tSessionId: 's', mSessionId: 's' } } as never)
  return { ctx, agent, c, prep, hello, cleanup }
}
const dev = (p: Record<string, unknown>) => [p.device, p.deviceId]

test('machine input: unknown, offline and unpaired computers are refused with a list of what is connected; a name or id picks it', async () => {
  const s = setup()
  try {
    await assert.rejects(s.prep({ command: 'ls', machine: 'toaster' }), /No paired computer is called "toaster". Connected computers: "sliger-ubuntu", "Nate's MacBook", "Mac mini"/)
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('mini')!, lastSeen: 0 })
    await assert.rejects(s.prep({ command: 'ls', machine: 'Mac mini' }), /"Mac mini" is offline\. Connected computers: "sliger-ubuntu", "Nate's MacBook"\./)
    s.ctx.bridge.machines.del('mini') // revoked/unpaired
    await assert.rejects(s.prep({ command: 'ls', machine: 'mini' }), /No paired computer is called "mini"/)
    assert.deepEqual(dev(await s.prep({ command: 'ls', machine: "nate's macbook" })), ["Nate's MacBook", 'mbp']) // case-insensitive name
    assert.deepEqual(dev(await s.prep({ command: 'ls', machine: 'mbp' })), ["Nate's MacBook", 'mbp']) // id
    const out = await s.prep({ command: 'ls', machine: 'mbp' })
    assert.ok(!('machine' in out)) // consumed
    assert.ok(s.ctx.db.prepare("SELECT 1 FROM audit WHERE kind='host_machine_chosen'").get())
    const exp = s.ctx.db.prepare("SELECT data FROM audit WHERE kind='host_machine_chosen' ORDER BY rowid DESC").get() as { data: string }
    assert.match(exp.data, /"why":"explicit"/)
  } finally { s.cleanup() }
})

test('machine input: the secrets gate judges the chosen computer, and a model-made deviceId steers nothing', async () => {
  const s = setup()
  try {
    const withSecret = { command: 'curl -H {{vault:x}} y' }
    await assert.rejects(s.prep({ ...withSecret, machine: 'mbp' }), /Secrets are not allowed on Nate's MacBook\. Turn on "Can use saved secrets"/)
    assert.deepEqual(dev(await s.prep({ ...withSecret, machine: 'sliger-ubuntu' })), ['sliger-ubuntu', 'sliger']) // home may
    s.ctx.bridge.setSecrets('mbp', true)
    assert.deepEqual(dev(await s.prep({ ...withSecret, machine: 'mbp' })), ["Nate's MacBook", 'mbp'])
    assert.equal((await s.prep({ command: 'ls', deviceId: 'mini' })).deviceId, 'sliger') // overwritten
  } finally { s.cleanup() }
})

test('placement: Auto goes to the cloud computer even when the owner types on a Mac', async () => {
  const s = setup()
  try {
    s.ctx.bridge.noteClient(s.agent.id, 'mbp')
    const p = await s.prep({ command: 'ls' })
    assert.deepEqual(dev(p), ['sliger-ubuntu', 'sliger'])
    assert.match((s.ctx.db.prepare("SELECT data FROM audit WHERE kind='host_machine_chosen' ORDER BY rowid DESC").get() as { data: string }).data, /"why":"auto"/)
  } finally { s.cleanup() }
})

test('placement: a need only the local computer meets (the owner asks, or a /Users path while the cloud is Linux) goes local', async () => {
  const s = setup()
  try {
    s.ctx.bridge.noteClient(s.agent.id, 'mbp')
    assert.deepEqual(dev(await s.prep({ command: 'ls', cwd: '/Users/nate/Desktop' })), ["Nate's MacBook", 'mbp'])
    s.ctx.approvals.noteWhere('s', 'mac') // "on my mac"
    assert.deepEqual(dev(await s.prep({ command: 'ls' })), ["Nate's MacBook", 'mbp'])
    s.ctx.approvals.noteWhere('s', undefined)
    // no local computer (a routine) with a local-only need: a clear error, never another computer
    await assert.rejects(s.prep({ command: 'ls', cwd: '/Users/nate' }, 'routine'), /needs the computer where you use Tabs.*no such computer is connected/)
  } finally { s.cleanup() }
})

test('placement: the Bot or global preference beats Auto, a pinned machine beats Cloud/Local, and the model\'s own pick beats all', async () => {
  const s = setup()
  try {
    s.ctx.bridge.noteClient(s.agent.id, 'mbp')
    s.ctx.settings.put({ runOn: 'local' }, 'owner')
    const local = await s.prep({ command: 'ls' })
    assert.deepEqual(dev(local), ["Nate's MacBook", 'mbp'])
    assert.deepEqual(dev(await s.prep({ command: 'ls' }, 'user', { ...s.agent, runOn: 'cloud' })), ['sliger-ubuntu', 'sliger']) // Bot beats global
    assert.deepEqual(dev(await s.prep({ command: 'ls' }, 'user', { ...s.agent, runOn: 'cloud', agentBox: 'mini' })), ['Mac mini', 'mini']) // pinned beats Cloud
    assert.deepEqual(dev(await s.prep({ command: 'ls', machine: 'sliger-ubuntu' }, 'user', { ...s.agent, agentBox: 'mini' })), ['sliger-ubuntu', 'sliger'])
    // a routine with the Local preference uses the Mac whose app was seen last
    assert.deepEqual(dev(await s.prep({ command: 'ls' }, 'routine')), ["Nate's MacBook", 'mbp'])
  } finally { s.cleanup() }
})

test('placement: an offline preferred computer falls back with a visible notice, and never to one that may not get the secrets', async () => {
  const s = setup()
  try {
    s.ctx.settings.put({ agentBox: 'mini' }, 'owner')
    const heard = collectNotices(s.ctx.hub)
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('mini')!, lastSeen: 0 })
    const f = await s.prep({ command: 'ls' })
    assert.deepEqual(dev(f), ['sliger-ubuntu (agent box Mac mini is offline)', 'sliger'])
    assert.ok(heard.some((t) => /Mac mini is offline. Running on sliger-ubuntu instead/.test(t)))
    assert.match((s.ctx.db.prepare("SELECT data FROM audit WHERE kind='host_machine_chosen' ORDER BY rowid DESC").get() as { data: string }).data, /"why":"fallback"/)
    // the cloud computer goes away: only the Mac without the secrets flag remains for a secret-carrying call
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('sliger')!, lastSeen: 0 })
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('mini')!, lastSeen: 0 })
    await assert.rejects(s.prep({ command: 'curl {{vault:x}}' }), /Mac mini is offline, and no other connected computer may use saved secrets/)
  } finally { s.cleanup() }
})

test('context and per-message note: every computer listed with the right cloud and local tags', async () => {
  const s = setup()
  try {
    const sys = async () => (await buildSystem(s.ctx, s.agent, buildSnapshot(s.ctx, s.agent, { provider: 'anthropic' }))).map((b) => b.text).join('\n')
    const text = await sys()
    assert.match(text, /- sliger-ubuntu: Linux, sh, paths like \/home\/…, cloud \(the server runs here\)/)
    assert.match(text, /- Nate's MacBook: macOS, zsh, paths like \/Users\/…\n/)
    assert.match(text, /- Mac mini: macOS, zsh/)
    assert.match(text, /make one call per computer/)
    assert.doesNotMatch(text, /their Mac|your Mac/)
    // client on the Mac: the Mac is local, sliger is cloud
    s.ctx.bridge.noteClient(s.agent.id, 'mbp')
    assert.equal(computersNow(s.ctx, s.agent), "<computers>sliger-ubuntu online (cloud); Nate's MacBook online (local, where the owner is using Tabs now); Mac mini online.</computers>")
    // client on sliger's own screen: sliger is local AND cloud (it also needs a Tabs app open there)
    s.hello('sliger', 'sliger-ubuntu', 'linux', { home: true, app: true })
    s.ctx.bridge.noteClient(s.agent.id, 'sliger')
    assert.match(computersNow(s.ctx, s.agent)!, /sliger-ubuntu online \(cloud\) \(local, where the owner is using Tabs now\)/)
    // an iOS client has no computer: the server's own is local while its app is open, whatever other computer with an app was seen last
    s.ctx.bridge.noteClient(s.agent.id, undefined)
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('mbp')!, lastSeen: Date.now() + 5000 })
    assert.match(computersNow(s.ctx, s.agent)!, /sliger-ubuntu online \(cloud\) \(local/)
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('sliger')!, capabilities: CAPS })
    assert.match(computersNow(s.ctx, s.agent)!, /Nate's MacBook online \(local/)
    // nobody has an app open: no local computer, and the note says so
    s.ctx.bridge.machines.put({ ...s.ctx.bridge.machines.get('mbp')!, capabilities: CAPS })
    assert.match(computersNow(s.ctx, s.agent)!, /No computer with the Tabs app open is connected/)
    // an unattended run has none, even with an app machine
    s.hello('mbp', "Nate's MacBook", 'darwin', { app: true })
    assert.equal(s.ctx.bridge.localMachine(s.agent.id, false), undefined)
    assert.equal(s.ctx.bridge.localMachine(s.agent.id, true)?.machineId, 'mbp')
  } finally { s.cleanup() }
})

test('the exec frame carries the shell of the machine that runs it, not the slot default', async () => {
  const s = setup()
  try {
    const frames: RequestFrame[] = []
    s.ctx.bridge.request = (async (f: RequestFrame, o: { onFrame?: (r: never) => void }) => { frames.push(f); const r = { type: 'control', requestId: (f as { requestId: string }).requestId, event: 'exit', exitCode: 0 } as never; o.onFrame?.(r); return r }) as never
    await tool('host_shell').run({ command: 'echo', deviceId: 'sliger' }, s.c() as never)
    await tool('host_shell').run({ command: 'echo', deviceId: 'mbp' }, s.c() as never)
    assert.deepEqual(frames.map((f) => f.type === 'exec' && f.shell), ['sh', 'zsh'])
  } finally { s.cleanup() }
})
