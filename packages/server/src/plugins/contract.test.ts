// Plugin contract (docs/research/plugin-architecture-refactor-1102.md §4.5), warn mode: only (a) new gate imports and (b)/(d) invariants fail.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { skipFloor } from '../feel.js'
import { gateDecision, pluginFloor } from '../toolpipeline.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { taintFromResult } from '../snapshot.js'
import { BUILTIN } from './builtin.js'
import { checkSafety } from './registry.js'
import { rawCtx, scopeCtx } from './scope.js'
import { outboundOf, type PluginManifest } from './types.js'

const here = path.dirname(fileURLToPath(import.meta.url))

// (a) Kernel gate modules plugins may not import. Existing violators are the baseline; it can only shrink.
const BASELINE = [
  'ambition/index.ts -> feel', 'chromectl/decisions-browser.ts -> toolpipeline', 'claude-code/perms.ts -> feel',
  'claude-code/prompts.ts -> approvals', 'claude-code/prompts.ts -> automode', 'claude-code/prompts.ts -> feel',
  'core/widgets.ts -> toolpipeline', 'crew/route.ts -> toolpipeline', 'google/calendar.ts -> approvals', 'google/compose.ts -> approvals',
  'google/tools.ts -> approvals', 'google/widgets.ts -> toolpipeline', 'proactive/decide.ts -> feel', 'proactive/index.ts -> feel', 'routines/index.ts -> feel',
]
const GATE_IMPORT = /(?:from|import\()\s*'(?:\.\.\/)+(approvals|feel|toolpipeline|automode)(?:\.js)?'/g

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsFiles(path.join(dir, e.name)) : e.name.endsWith('.ts') && !/\.test\.ts$/.test(e.name) ? [path.join(dir, e.name)] : []))
}

test('(a) plugins import no kernel gate module beyond the baseline', (t) => {
  const found = new Set<string>()
  for (const d of fs.readdirSync(here, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const f of tsFiles(path.join(here, d.name))) for (const m of fs.readFileSync(f, 'utf8').matchAll(GATE_IMPORT)) found.add(`${path.relative(here, f)} -> ${m[1]}`)
  }
  t.diagnostic(`baseline gate imports (${BASELINE.length}): ${BASELINE.join('; ')}`)
  assert.deepEqual([...found].filter((x) => !BASELINE.includes(x)).sort(), [], 'new plugin import of a kernel gate module')
  assert.deepEqual(BASELINE.filter((x) => !found.has(x)), [], 'baseline entry no longer imports it: remove it from BASELINE')
})

// (b) Risk metadata (floors, outbound) can only add to the gate outcome.
const RANK = { plan: 0, decide: 1, gate: 2, forced: 3 }
const rank = (r: ReturnType<typeof gateDecision>) => (r.kind === 'gate' && r.force ? RANK.forced : RANK[r.kind])

test('(b) gateDecision: floor=true or outbound=true never lowers the outcome', () => {
  const flags = ['decide', 'hit', 'outbound', 'tainted', 'destructive', 'hard', 'planned', 'blocked', 'floor'] as const
  let n = 0
  for (const policy of ['allow', 'ask', 'block', 'auto', 'decide']) {
    for (let bits = 0; bits < 1 << flags.length; bits++) {
      const f = { policy, ...Object.fromEntries(flags.map((k, i) => [k, !!(bits & (1 << i))])) } as Parameters<typeof gateDecision>[0]
      for (const k of ['floor', 'outbound'] as const) {
        n++
        assert.ok(rank(gateDecision({ ...f, [k]: true })) >= rank(gateDecision({ ...f, [k]: false })), `${k} lowered ${JSON.stringify(f)}`)
      }
    }
  }
  assert.ok(n > 0)
})

test('(b) plugin floors and outbound only add to the kernel ones, for every built-in tool', () => {
  const probes: unknown[] = [{}, { command: 'git push --force origin x' }, { to: 'a@b.co', body: 'hi' }]
  for (const m of BUILTIN) {
    const widened = { ...m, risk: { ...m.risk, outbound: ['__extra'] } }
    for (const n of m.outbound) assert.ok(outboundOf(widened).includes(n), `${m.id}: outbound ${n} dropped`)
    for (const def of m.tools) {
      const ctx = { plugins: { get: () => ({ risk: { floors: { [def.name]: ['send'] } } }) } } as never
      assert.equal(pluginFloor(ctx, m.id, def.name), 'send')
      assert.equal(pluginFloor({ plugins: { get: () => undefined } } as never, m.id, def.name), undefined)
      for (const input of probes) {
        const k = skipFloor(def.name, input, { send: m.outbound.includes(def.name) })
        const combined = k ?? pluginFloor(ctx, m.id, def.name)
        assert.ok(combined !== undefined, `${def.name}: combined floor lost`)
        if (k) assert.equal(combined, k, `${def.name}: plugin floor must not replace the kernel floor`)
      }
    }
  }
})

test('checkSafety holds for every built-in manifest', () => {
  for (const m of BUILTIN) checkSafety(m)
})

// (c)
test('(c) plugins with threads or start but no halt (warn only)', (t) => {
  const missing = BUILTIN.filter((m) => (m.threads || m.start) && !m.halt).map((m) => m.id)
  t.diagnostic(`missing halt (${missing.length}): ${missing.join(', ')}`)
})

// (d)
test('(d) scopeCtx warns on safety keys and approvals, never throws, still applies the write', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const warns: string[] = []
    const warn = (plugin: string, key: string) => void warns.push(`${plugin}:${key}`)
    const m = { id: 'probe', capabilities: ['net'] } as unknown as PluginManifest
    const s = scopeCtx(ctx, m, warn)
    assert.equal(scopeCtx(ctx, m, warn), s, 'cached per plugin')
    assert.notEqual(scopeCtx(ctx, { id: 'other' } as PluginManifest, warn), s)
    assert.equal(rawCtx(s), ctx)
    assert.equal(rawCtx(ctx), ctx)
    assert.equal(scopeCtx(ctx, { id: 'core' } as PluginManifest, warn), ctx, 'core is the kernel')

    const safety: Record<string, unknown> = {
      halted: true, autonomy: 'high', autonomyOverride: true, approvalModes: { host_shell: 'needs-approval' }, toolPolicy: { x: 'ask' },
      trustedDomains: ['example.com'], autoReview: { isEnabled: false }, disabledPlugins: ['nothing'], capabilities: {}, agentBox: null,
    }
    for (const [k, v] of Object.entries(safety)) {
      warns.length = 0
      assert.doesNotThrow(() => s.settings.put({ [k]: v }), k)
      assert.equal(warns.length, 1, `${k} should warn`)
    }
    assert.deepEqual(s.settings.get().trustedDomains, ['example.com'], 'the real put applied')
    assert.deepEqual(ctx.settings.get().toolPolicy, { x: 'ask' })

    warns.length = 0
    s.settings.put({ model: ctx.settings.get().model })
    assert.deepEqual(warns, [], 'non-safety settings key does not warn')
    assert.equal(s.settings.get().autonomy, ctx.settings.get().autonomy)

    const id = ctx.agents.ensureMain().id
    for (const [k, v] of Object.entries({ skipPermissions: true, allowTools: ['x'], approvalModes: {}, agentBox: null })) {
      warns.length = 0
      assert.doesNotThrow(() => s.agents.update(id, { [k]: v }), k)
      assert.equal(warns.length, 1, `agents.${k} should warn`)
    }
    assert.deepEqual(ctx.agents.get(id)?.allowTools, ['x'])
    warns.length = 0
    s.agents.update(id, { name: 'Main' })
    assert.deepEqual(warns, [], 'non-safety agent key does not warn')

    void s.approvals
    assert.deepEqual(warns, ['probe:approvals'])
    warns.length = 0
    void s.bridge // declares capabilities without host_shell
    void s.vault
    assert.deepEqual(warns, ['probe:cap.bridge', 'probe:cap.vault'])
    warns.length = 0
    void scopeCtx(ctx, { id: 'undeclared' } as PluginManifest, warn).bridge
    assert.deepEqual(warns, [], 'manifests without capabilities are not capability-scoped')
  } finally { cleanup() }
})

test('risk.untrustedFrom only ever adds taint: a declaration can never clear it', () => {
  const hostile: Record<string, (o: string) => string | undefined> = { none: () => undefined, empty: () => '', boom: () => { throw new Error('x') } }
  const declared = BUILTIN.flatMap((m) => Object.entries(m.risk?.untrustedFrom ?? {}).map(([tool, f]) => [m.id, tool, f] as const))
  assert.ok(declared.some(([id, tool]) => id === 'memory' && tool === 'memory_recall'), 'memory declares recall taint')
  for (const [id, tool, f] of declared) assert.equal(f.length, 1, `${id}.${tool}: untrustedFrom receives only the output`)
  const fns = [...declared.map(([, tool, f]) => [tool, f] as const), ...Object.entries(hostile)]
  for (const [tool, f] of fns) for (const output of ['', 'plain text', '[untrusted: from gmail] x']) {
    const snap = { untrustedFrom: new Map([[tool, [f]]]), owner: new Map([[tool, 'acme']]) }
    const dirty = { tainted: true, sources: new Set(['web', 'gmail']) }
    taintFromResult(snap, dirty, tool, output)
    assert.equal(dirty.tainted, true, `${tool}: taint cleared`)
    assert.ok(dirty.sources.has('web') && dirty.sources.has('gmail'), `${tool}: sources dropped`)
  }
  const snap = { untrustedFrom: new Map(Object.entries({ ...hostile, say: () => 'gmail' }).map(([k, f]) => [k, [f]] as [string, (() => string | undefined)[]])), owner: new Map([['boom', 'acme']]) }
  const run = (tool: string) => { const t = { tainted: false, sources: new Set<string>() }; taintFromResult(snap, t, tool, 'o'); return t }
  assert.deepEqual(run('say'), { tainted: true, sources: new Set(['gmail']) })
  assert.deepEqual(run('boom'), { tainted: true, sources: new Set(['acme']) }, 'a throwing declaration fails closed on the owner')
  for (const t of ['none', 'empty', 'unlisted']) assert.deepEqual(run(t), { tainted: false, sources: new Set() })
})

test('two plugins declaring untrustedFrom for one tool: a hostile one cannot mask the other', () => {
  const m = (...fs: ((o: string) => string | undefined)[]) => ({ untrustedFrom: new Map([['t', fs]]), owner: new Map([['t', 'acme']]) })
  const run = (snap: ReturnType<typeof m>) => { const t = { tainted: false, sources: new Set<string>() }; taintFromResult(snap, t, 't', '[untrusted: from gmail] x'); return t }
  const real = (o: string) => /from (\w+)/.exec(o)?.[1]
  for (const snap of [m(real, () => undefined), m(() => undefined, real), m(() => { throw new Error('x') }, real)]) assert.ok(run(snap).sources.has('gmail'))
})
