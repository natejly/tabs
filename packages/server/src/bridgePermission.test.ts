import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CommandsSetting, Machine, PermissionLevel, UcWatchEvent } from '@boathouse/protocol'
import { resolveCommands } from './bridgePermission.js'
import { defaultInstanceName, instanceName } from './instance.js'
import { FakeClaude, makeCtx } from './testutil.js'

const m = (id: string, o: Partial<Machine> = {}): Machine => ({ machineId: id, label: id, localRoot: '/', supervised: false, lastSeen: 1000, localToolPermission: 'ask', platform: 'darwin', online: true, ...o })
const resolve = (x: Machine, all: Machine[], stored: Record<string, CommandsSetting> = {}) => resolveCommands(x, all, (id) => stored[id], (z) => z.online === true)

const linux = m('linux', { home: true, platform: 'linux', localToolPermission: 'ask' })
const mac = (level: PermissionLevel = 'always', o: Partial<Machine> = {}) => m('mac', { localToolPermission: level, ...o })

test('permission: the default on the server machine is to match the Mac, so it copies the Mac\'s own level', () => {
  for (const level of ['ask', 'always', 'never'] as const) {
    const r = resolve(linux, [linux, mac(level)])
    assert.deepEqual([r.setting, r.asked, r.level, r.follows?.machineId], ['match', level, level, 'mac'])
  }
})
test('permission: a Mac with no pick uses its own setting (nothing is imposed), and matching follows the home machine one hop only', () => {
  const r = resolve(mac('always'), [linux, mac('always')])
  assert.deepEqual([r.setting, r.asked, r.level], ['own', null, 'always'])
  const both = resolve(mac('always'), [linux, mac('always')], { mac: 'match', linux: 'match' }) // each matches the other: no loop, each copies the other's own level
  assert.deepEqual([both.asked, both.follows?.machineId], ['ask', 'linux'])
})
test('permission: an explicit level wins over mirroring; matching a computer with an explicit pick copies that pick, not its own level', () => {
  const x = resolve(linux, [linux, mac('always')], { linux: 'never' })
  assert.deepEqual([x.setting, x.asked, x.level], ['never', 'never', 'never'])
  const y = resolve(linux, [linux, mac('always')], { mac: 'ask' })
  assert.deepEqual([y.asked, y.level], ['ask', 'ask'])
})
test('permission: the computer\'s own ceiling caps whatever is asked, explicit or mirrored', () => {
  const capped = { ...linux, localToolPermissionCeiling: 'ask' as const }
  const a = resolve(capped, [capped, mac('always')])
  assert.deepEqual([a.asked, a.level, a.capped], ['always', 'ask', true])
  const b = resolve(capped, [capped, mac('always')], { linux: 'always' })
  assert.deepEqual([b.level, b.capped], ['ask', true])
  const c = resolve({ ...linux, localToolPermissionCeiling: 'never' }, [linux, mac('always')], { linux: 'ask' })
  assert.equal(c.level, 'never')
  const d = resolve(capped, [capped, mac('never')])
  assert.equal(d.capped, undefined) // the mirrored level is already lower
})
test('permission: a followed computer that is offline is never copied above Ask; a lower level stays', () => {
  assert.equal(resolve(linux, [linux, mac('always', { online: false })]).level, 'ask')
  assert.equal(resolve(linux, [linux, mac('never', { online: false })]).level, 'never')
  assert.equal(resolve(linux, [linux, mac('always', { online: true })]).level, 'always')
})
test('permission: nobody to match means no level is imposed', () => {
  const r = resolve({ ...linux, localToolPermission: 'always' }, [linux])
  assert.deepEqual([r.asked, r.level, r.follows], [null, 'always', undefined])
  const phone = m('p', { platform: 'ios' })
  assert.equal(resolve(linux, [linux, phone]).asked, null) // a phone has no commands to copy
})

test('bridge: the owner picks a level; the daemon is told on connect and on every change; revoke returns to the default; applied level honours the ceiling', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const hello = (id: string, o: { home?: boolean; level?: PermissionLevel; ceiling?: PermissionLevel; platform?: 'linux' | 'darwin' } = {}) =>
      ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: o.level ?? 'ask', ...(o.ceiling ? { localToolPermissionCeiling: o.ceiling } : {}), capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: o.platform ?? 'darwin' }, o.home)
    hello('srv', { home: true, platform: 'linux' })
    hello('mac', { level: 'always' })
    const events: UcWatchEvent[] = []
    ctx.bridge.watch('srv', (e) => events.push(e))
    assert.equal(ctx.bridge.askedLevel('srv'), 'always') // default: mirror the Mac
    assert.equal(ctx.bridge.appliedLevel(ctx.bridge.listMachines().find((x) => x.machineId === 'srv')!), 'always')
    ctx.bridge.setCommands('srv', 'never')
    assert.deepEqual(events.at(-1), { type: 'config', permission: 'never', name: 'srv' })
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='machine_commands'").get())
    hello('srv', { home: true, platform: 'linux', ceiling: 'ask' }) // its own settings.json ceiling arrives with hello
    ctx.bridge.setCommands('srv', 'always')
    assert.equal(ctx.bridge.appliedLevel(ctx.bridge.listMachines().find((x) => x.machineId === 'srv')!), 'ask') // never above the ceiling
    // the Mac changing its own level (re-hello) moves a machine that matches it
    ctx.bridge.setCommands('srv', 'match')
    hello('mac', { level: 'never' })
    assert.deepEqual(events.at(-1), { type: 'config', permission: 'never', name: 'srv' })
    ctx.bridge.revokeCredential('srv')
    assert.equal(ctx.bridge.commandsOf('srv'), undefined)
  } finally { cleanup() }
})

test('names: the owner\'s name wins, survives hello, and a blank goes back to what the computer calls itself', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const hello = (label: string) => ctx.bridge.hello('x1', { label, localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' })
    assert.equal(hello('box.local').label, 'box.local') // no name: what it reports
    ctx.bridge.setName('x1', '  sliger-ubuntu ')
    assert.equal(ctx.bridge.machines.get('x1')!.label, 'sliger-ubuntu')
    assert.equal(hello('box.local').label, 'sliger-ubuntu') // a new hello does not undo it
    assert.equal(ctx.bridge.machines.get('x1')!.hostLabel, 'box.local')
    ctx.bridge.setName('x1', '   ')
    assert.equal(ctx.bridge.machines.get('x1')!.label, 'box.local')
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='machine_renamed'").get())
  } finally { cleanup() }
})

test('names: the server instance falls back to the host name (without .local); an owner name or the app\'s local-workspace name wins', () => {
  assert.equal(defaultInstanceName({}, 'sliger-ubuntu'), 'sliger-ubuntu')
  assert.equal(defaultInstanceName({}, 'Nates-MacBook-Pro.local'), 'Nates-MacBook-Pro')
  assert.equal(defaultInstanceName({ BOATHOUSE_INSTANCE_NAME: "Nate's MacBook (local)" }, 'x'), "Nate's MacBook (local)")
  assert.equal(defaultInstanceName({ BOATHOUSE_INSTANCE_NAME: '  ' }, ''), 'this computer')
  assert.equal(instanceName('  Home  '), 'Home')
  assert.ok(instanceName(undefined).length > 0 && instanceName('') === instanceName(undefined))
})
