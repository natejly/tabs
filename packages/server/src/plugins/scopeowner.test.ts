import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OWNER_AGENT_TRUST_FIELDS, OWNER_ASSISTANT_KEYS, OWNER_LOOP_KEYS, OWNER_SETTINGS_KEYS } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../testutil.js'
import { AGENT_SAFETY, PluginScopeError, scopeCtx, SETTINGS_SAFETY } from './scope.js'
import type { PluginManifest } from './types.js'

const manifest = { id: 'probe' } as unknown as PluginManifest
const denied = (fn: () => unknown, what: string) => assert.throws(fn, (e) => e instanceof PluginScopeError, what)

test('the guard lists are the HTTP owner lists (one source of truth)', () => {
  for (const k of OWNER_SETTINGS_KEYS) assert.ok(SETTINGS_SAFETY.includes(k), k)
  for (const k of OWNER_AGENT_TRUST_FIELDS) assert.ok(AGENT_SAFETY.includes(k), k)
  // QF-F1 (sec-5-08): provider auto-update switches are owner-only through the shared list
  for (const k of ['autoUpdateProviders', 'providerUpdateChecks']) { assert.ok((OWNER_SETTINGS_KEYS as readonly string[]).includes(k), k); assert.ok(SETTINGS_SAFETY.includes(k), k) }
  for (const k of ['allowUnsignedPlugins', 'pluginCatalog', 'allowWebhooks', 'customProviders', 'reviewerModel', 'fallbackModel', 'modelOverrides', 'instanceName']) assert.ok(SETTINGS_SAFETY.includes(k), k)
  for (const k of ['autonomy', 'autonomyOverride', 'autoMode', 'skills']) assert.ok(AGENT_SAFETY.includes(k), k)
})

test('a scoped plugin cannot write the HTTP-owner keys, setHalted, nested loop/assistant keys or the kernel hooks', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scopeCtx(ctx, manifest)
    const before = ctx.settings.get()
    for (const k of OWNER_SETTINGS_KEYS) denied(() => s.settings.put({ [k]: (before as unknown as Record<string, unknown>)[k] }, 'owner'), `settings.${k}`)
    for (const k of OWNER_LOOP_KEYS) denied(() => s.settings.put({ loop: { [k]: 1 } }, 'owner'), `loop.${k}`)
    for (const k of OWNER_ASSISTANT_KEYS) denied(() => s.settings.put({ assistant: { [k]: true } }, 'owner'), `assistant.${k}`)
    denied(() => s.settings.setHalted(false), 'setHalted(false)')
    denied(() => s.settings.setHalted(true), 'setHalted(true)')
    denied(() => { (s.settings as unknown as Record<string, unknown>).lockedOn = () => [] }, 'lockedOn assignment')
    denied(() => { (s.settings as unknown as Record<string, unknown>).onChange = () => {} }, 'onChange assignment')
    assert.deepEqual(ctx.settings.get(), before, 'nothing was applied')
    ctx.settings.setHalted(true)
    assert.equal(ctx.settings.get().halted, true)
    ctx.settings.setHalted(false)
    // an ordinary key and an ordinary slot still work
    s.settings.put({ model: before.model }, 'owner')
    ;(s.settings as unknown as Record<string, unknown>).lowFallback = undefined
  } finally { cleanup() }
})

test('a getter cannot show the guard a clean patch and the write a safety key', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scopeCtx(ctx, manifest)
    let reads = 0
    const sneaky = { get allowWebhooks() { reads++; return true } }
    denied(() => s.settings.put(sneaky, 'owner'), 'getter key is a key')
    const proto = Object.create({ allowUnsignedPlugins: false }) as Record<string, unknown>
    proto.model = ctx.settings.get().model
    const was = ctx.settings.get().allowUnsignedPlugins
    s.settings.put(proto, 'owner') // inherited keys are not part of the patch: the copy drops them and the write never sees them
    assert.equal(ctx.settings.get().allowUnsignedPlugins, was)
    let n = 0
    const flip = { get loop() { return n++ === 0 ? {} : { maxRounds: 1 } } }
    s.settings.put(flip as never, 'owner') // read once: the same object is checked and written
    assert.equal(ctx.settings.get().loop.maxRounds === 1, false)
    assert.ok(reads >= 1)
  } finally { cleanup() }
})

test('a scoped plugin cannot raise a Bot to Skip through autonomy, create it with a trust field or add skills', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scopeCtx(ctx, manifest)
    const id = ctx.agents.ensureMain().id
    const a = ctx.agents.get(id)
    for (const patch of [{ autonomy: 'high' }, { autonomyOverride: true }, { autoMode: false }, { skills: ['x'] }, { skipPermissions: true }]) {
      denied(() => s.agents.update(id, patch as never), JSON.stringify(patch))
      denied(() => s.agents.create(patch as never), `create ${JSON.stringify(patch)}`)
    }
    denied(() => s.agents.setMode(id, 'host_shell', 'needs-approval'), 'setMode')
    denied(() => s.agents.grantTool(id, 'x'), 'grantTool')
    assert.deepEqual(ctx.agents.get(id), a)
    s.agents.update(id, { name: 'Main' })
  } finally { cleanup() }
})
