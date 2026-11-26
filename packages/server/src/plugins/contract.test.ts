// Plugin contract (docs/research/plugin-architecture-refactor-1102.md §4.5), enforced: (a) new gate imports, (b) risk metadata, (c) required halt, (d) scoped ctx throws.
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
import { checkDeclarations, checkSafety } from './registry.js'
import { AGENT_SAFETY, PluginScopeError, rawCtx, scopeCtx, SETTINGS_SAFETY } from './scope.js'
import { outboundOf, type PluginManifest } from './types.js'

const here = path.dirname(fileURLToPath(import.meta.url))

// (a) Kernel gate modules plugins may not import. The one allowed door is ../gateapi.js (pure helpers; its export list is pinned below). gatectx is banned too: makeGate would sidestep the capability.
const GATE_PLUGINS: string[] = ['agents', 'boathouse-browser', 'claude-code', 'crew', 'health', 'mac', 'recovery', 'vault']
const GATE_IMPORT = /(?:from|import\s*\(?)\s*'(?:\.\.\/)+(approvals|feel|toolpipeline|automode|gatectx)(?:\.js)?'/g

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsFiles(path.join(dir, e.name)) : e.name.endsWith('.ts') && !/\.test\.ts$/.test(e.name) ? [path.join(dir, e.name)] : []))
}

test('(a) plugins import no kernel gate module (approvals, feel, toolpipeline, automode); gateapi is the only door', () => {
  const found: string[] = []
  for (const d of fs.readdirSync(here, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const f of tsFiles(path.join(here, d.name))) for (const m of fs.readFileSync(f, 'utf8').matchAll(GATE_IMPORT)) found.push(`${path.relative(here, f)} -> ${m[1]}`)
  }
  assert.deepEqual(found.sort(), [], 'plugin imports a kernel gate module: use ../../gateapi.js or ctx.gate')
  assert.ok(GATE_IMPORT.test("import type { X } from '../../approvals.js'") && ((GATE_IMPORT.lastIndex = 0), true), 'the pattern catches import type')
})

test('(a) gateapi exports exactly the pure helpers: adding a power needs an edit here (and owner review)', async () => {
  assert.deepEqual(Object.keys(await import('../gateapi.js')).sort(), ['CANCEL_ALL', 'EXPIRED_REASON', 'alwaysHuman', 'auditView', 'cancelAllTyped', 'classify', 'dangerHit', 'deterministicIntent', 'forceOrReset', 'isNarration', 'looksVerified', 'mergeHit', 'ownerTexts', 'repoDeleteHit', 'routineIntent', 'skipFloor', 'skipSource', 'targetOf'])
})

test("(a) built-ins declaring the 'gate' capability (ctx.gate.ask can self-waive a card): this list may only shrink without owner review", () => {
  assert.deepEqual(BUILTIN.filter((m) => m.capabilities?.includes('gate')).map((m) => m.id).sort(), GATE_PLUGINS)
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

// (c) Stop all needs every plugin that runs work to say how it halts (a no-op halt documents that the kernel already covers it).
test('(c) every built-in with jobs, threads or start has a halt, and boot refuses one without', () => {
  assert.deepEqual(BUILTIN.filter((m) => (m.jobs?.length || m.threads || m.start) && !m.halt).map((m) => m.id), [])
  const probe = (extra: Partial<PluginManifest>) => ({ id: 'probe', name: 'p', icon: 'x', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false, ...extra }) as PluginManifest
  const threads = { owns: () => false, send: async () => ({}), interrupt: () => false } as unknown as PluginManifest['threads']
  const jobs = [{ id: 'j', every: 1000, run: async () => {} }]
  for (const extra of [{ start: () => () => {} }, { jobs }, { threads }]) {
    assert.throws(() => checkDeclarations([probe(extra)]), /plugin probe: declares jobs\/threads\/start but no halt\(\)/)
    assert.doesNotThrow(() => checkDeclarations([probe({ ...extra, halt: () => 0 })]))
  }
  assert.doesNotThrow(() => checkDeclarations([probe({})]))
})

// (d)
test('(d) scopeCtx throws PluginScopeError on safety keys, approvals and missing capabilities; nothing is applied', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const m = { id: 'probe', capabilities: ['net'] } as unknown as PluginManifest
    const s = scopeCtx(ctx, m)
    assert.equal(scopeCtx(ctx, m), s, 'cached per plugin')
    assert.notEqual(scopeCtx(ctx, { id: 'other' } as PluginManifest), s)
    assert.equal(rawCtx(s), ctx)
    assert.equal(rawCtx(ctx), ctx)
    assert.equal(scopeCtx(ctx, { id: 'core' } as PluginManifest), ctx, 'core is the kernel')
    const denied = (fn: () => unknown, what: string) => assert.throws(fn, (e) => e instanceof PluginScopeError && /^plugin probe: /.test(e.message), what)

    const before = ctx.settings.get()
    const safety: Record<string, unknown> = {
      halted: true, autonomy: 'high', autonomyOverride: true, approvalModes: { host_shell: 'needs-approval' }, toolPolicy: { x: 'ask' },
      trustedDomains: ['example.com'], autoReview: { isEnabled: false }, disabledPlugins: ['nothing'], capabilities: {}, agentBox: null,
    }
    assert.deepEqual(Object.keys(safety).sort(), [...SETTINGS_SAFETY].sort(), 'every safety key is probed')
    for (const [k, v] of Object.entries(safety)) denied(() => s.settings.put({ [k]: v }, 'owner'), `settings.${k}`)
    assert.deepEqual(ctx.settings.get(), before, 'no safety write applied')

    const id = ctx.agents.ensureMain().id
    const agent = ctx.agents.get(id)
    for (const [k, v] of Object.entries({ skipPermissions: true, allowTools: ['x'], approvalModes: {}, agentBox: null })) denied(() => s.agents.update(id, { [k]: v }), `agents.${k}`)
    assert.deepEqual(ctx.agents.get(id), agent, 'no agent safety write applied')

    // non-safety keys still work
    s.settings.put({ model: ctx.settings.get().model }, 'owner')
    assert.equal(s.settings.get().autonomy, ctx.settings.get().autonomy)
    s.agents.update(id, { name: 'Main' })
    assert.equal(ctx.agents.get(id)?.name, 'Main')

    // approvals: kernel-only, even for a plugin that declares 'gate'; ctx.gate needs the capability
    denied(() => s.approvals, 'approvals')
    const gated = scopeCtx(ctx, { id: 'gater', capabilities: ['gate'] } as unknown as PluginManifest)
    assert.throws(() => gated.approvals, (e) => e instanceof PluginScopeError && /kernel-only/.test(e.message), 'approvals with gate')
    denied(() => s.gate, 'gate without the capability')
    assert.equal(gated.gate, ctx.gate)
    // settle forwards just (id, resolution): extra args never reach approvals.resolve
    const real = ctx.approvals.resolve
    const calls: unknown[][] = []
    ctx.approvals.resolve = ((...a: unknown[]) => (calls.push(a), false)) as never
    try { (gated.gate.settle as (...a: unknown[]) => boolean)('x', 'allow-once', 'proof', { a: 1 }, 'hash') } finally { ctx.approvals.resolve = real }
    assert.deepEqual(calls, [['x', 'allow-once']])

    // capabilities: undeclared manifests declare nothing
    const bare = scopeCtx(ctx, { id: 'probe' } as PluginManifest)
    for (const c of [s, bare]) {
      denied(() => c.bridge, 'bridge')
      const hooks = { resolve: async () => ({}), scrub: (t: string) => `s:${t}`, scrubAll: (t: string) => `all:${t}` }
      ;(ctx as { vault: unknown }).vault = hooks
      assert.equal(c.vault?.scrubAll?.('x'), 'all:x', 'scrubAll needs no capability')
      denied(() => c.vault?.resolve, 'vault.resolve')
      denied(() => c.vault?.scrub, 'vault.scrub')
      ;(ctx as { vault: unknown }).vault = undefined
      assert.equal(c.vault, undefined)
    }
    assert.equal(scopeCtx(ctx, { id: 'bridgeuser', capabilities: ['host_shell'] } as unknown as PluginManifest).bridge, ctx.bridge)
    ;(ctx as { vault: unknown }).vault = {}
    assert.equal(scopeCtx(ctx, { id: 'v', capabilities: ['vault:resolve'] } as unknown as PluginManifest).vault, ctx.vault)

    // an injected handler observes instead of throwing, and the call goes through (tests of the hook wiring use this)
    const seen: string[] = []
    const o = scopeCtx(ctx, { id: 'observer' } as PluginManifest, (p, k) => void seen.push(`${p}:${k}`))
    o.settings.put({ trustedDomains: ['seen.example'] }, 'owner')
    void o.approvals
    assert.deepEqual(seen, ['observer:settings.trustedDomains', 'observer:approvals'])
    assert.deepEqual(ctx.settings.get().trustedDomains, ['seen.example'])
  } finally { cleanup() }
})

// (e) Static guarantee that nothing throws in normal use: plugins call each other's modules with their OWN scoped ctx, so scan the transitive import closure.
const IMPORT = /(?:from|import\()\s*'(\.[^']*)'/g
function resolveImport(from: string, spec: string): string | undefined {
  const base = path.resolve(path.dirname(from), spec.replace(/\.js$/, ''))
  for (const c of [`${base}.ts`, path.join(base, 'index.ts')]) if (fs.existsSync(c)) return c
}
function closureOf(dir: string): string[] {
  const seen = new Set<string>()
  const todo = tsFiles(dir)
  while (todo.length) {
    const f = todo.pop()!
    if (seen.has(f)) continue
    seen.add(f)
    for (const m of fs.readFileSync(f, 'utf8').matchAll(IMPORT)) {
      const r = resolveImport(f, m[1]!)
      // plugin files only: kernel files (outside plugins/ or directly in it), types.ts/scope.ts are not followed
      if (r && r.startsWith(here + path.sep) && path.dirname(r) !== here && !/\.test\.ts$/.test(r)) todo.push(r)
    }
  }
  return [...seen]
}
const codeLines = (f: string) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map(([n, l]) => [n, l.replace(/\s\/\/.*$/, '')] as const)
const CTX = String.raw`(?:\bctx|\.ctx)`
const keyRe = (keys: string[]) => new RegExp(`\\b(?:${keys.join('|')})\\b\\s*[:,}]|autonomyPatch`)

test('(e) the import closure of each plugin only touches approvals, gate, bridge and vault it is allowed to', () => {
  const bad: string[] = []
  for (const m of BUILTIN) {
    const dir = path.join(here, m.id)
    if (m.id === 'core' || !fs.existsSync(dir)) continue // core is the kernel: it gets the raw ctx
    for (const f of closureOf(dir)) {
      const rel = path.relative(here, f)
      for (const [n, l] of codeLines(f)) {
        const at = `${m.id}: ${rel}:${n}`
        if (/\.approvals\b/.test(l)) bad.push(`${at} reads .approvals (kernel-only)`)
        if (!rel.startsWith('core/') && /(?<!approvals)\.gate\b/.test(l) && // core's own handlers run with the raw ctx; plugins only import its pure helpers
           !m.capabilities?.includes('gate')) bad.push(`${at} reads ctx.gate without the gate capability`)
        if (new RegExp(`${CTX}\\.bridge\\b`).test(l) && !m.capabilities?.includes('host_shell')) bad.push(`${at} reads ctx.bridge without host_shell`)
        if (new RegExp(`${CTX}\\.vault\\b(?!\\??\\.scrubAll)(?!\\s*=[^=])`).test(l) && !m.capabilities?.includes('vault:resolve')) bad.push(`${at} reads ctx.vault beyond scrubAll without vault:resolve`)
      }
    }
  }
  assert.deepEqual(bad, [])
})

test('(e) safety-key writes anywhere in a plugin closure go through rawCtx (the others would throw)', () => {
  const bad: string[] = []
  const all = new Set(BUILTIN.flatMap((m) => (fs.existsSync(path.join(here, m.id)) ? closureOf(path.join(here, m.id)) : [])))
  for (const f of all) {
    for (const [n, l] of codeLines(f)) {
      for (const [call, keys] of [['settings.put(', SETTINGS_SAFETY], ['agents.update(', AGENT_SAFETY]] as const) {
        const i = l.indexOf(call)
        if (i < 0) continue
        const rest = l.slice(i + call.length)
        if (keyRe(keys).test(rest) && !l.slice(0, i).endsWith('rawCtx(ctx).')) bad.push(`${path.relative(here, f)}:${n}`)
      }
    }
  }
  assert.deepEqual(bad, [])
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

// Instant voice commands run from the desktop with no tool call. The Bot must have no way to request or reach them.
test('instant commands: no built-in tool is named like one, and no server source mentions the act helper', () => {
  const names = BUILTIN.flatMap((m) => m.tools.map((t) => t.name))
  assert.deepEqual(names.filter((n) => /instant|command_audit|voice_command|^boathouse_act|act_helper/i.test(n)), [])
  const hits: string[] = []
  // Escaped: desktop's dictationContract test scans server sources for the act helper's name, so this file must not contain it; the regex still matches it.
  for (const f of tsFiles(path.join(here, '..'))) if (/boathouse-\u0061ct/.test(fs.readFileSync(f, 'utf8'))) hits.push(path.relative(here, f))
  assert.deepEqual(hits, [])
})
