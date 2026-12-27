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
import { buildDigest } from './botcomputer/digest.js'
import { checkDeclarations, checkSafety } from './registry.js'
import { AGENT_SAFETY, PluginScopeError, rawCtx, scopeCtx, SETTINGS_SAFETY } from './scope.js'
import { outboundOf, type PluginManifest } from './types.js'

const here = path.dirname(fileURLToPath(import.meta.url))

// (a) Kernel gate modules plugins may not import. The one allowed door is ../gateapi.js (pure helpers; its export list is pinned below). gatectx is banned too: makeGate would sidestep the capability.
const GATE_PLUGINS: string[] = ['agents', 'boathouse-browser', 'claude-code', 'crew', 'health', 'mac', 'mcp', 'recovery', 'vault'] // 'mcp' (MCP-APPS PR): a view's tool call asks the owner through ctx.gate.ask; flagged for owner review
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
  assert.deepEqual(Object.keys(await import('../gateapi.js')).sort(), ['CANCEL_ALL', 'EXPIRED_REASON', 'alwaysHuman', 'auditView', 'breaksOwnerRule', 'cancelAllTyped', 'classify', 'dangerHit', 'deterministicIntent', 'forceOrReset', 'isNarration', 'looksVerified', 'mergeHit', 'ownerTexts', 'remindAt', 'repoDeleteHit', 'routineIntent', 'skipFloor', 'skipSource', 'targetOf'])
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
      customProviders: [], allowUnsignedPlugins: true, workflowsEnabled: true, pluginCatalog: 'https://example.com/x', allowWebhooks: true, holdWebhooks: true, autoUpdateProviders: true, providerUpdateChecks: true, routineGateScripts: true, agentSchedules: true,
      runOn: 'mac', instanceName: 'x', modelOverrides: {}, usageConfig: {}, usageSources: {}, reviewerModel: 'm', fallbackModel: 'm',
    }
    assert.deepEqual(Object.keys(safety).sort(), [...SETTINGS_SAFETY].sort(), 'every safety key is probed')
    for (const [k, v] of Object.entries(safety)) denied(() => s.settings.put({ [k]: v }, 'owner'), `settings.${k}`)
    assert.deepEqual(ctx.settings.get(), before, 'no safety write applied')

    const id = ctx.agents.ensureMain().id
    const agent = ctx.agents.get(id)
    for (const [k, v] of Object.entries({ skipPermissions: true, allowTools: ['x'], approvalModes: {}, agentBox: null, runOn: 'mac', autonomy: 'high', autonomyOverride: true, autoMode: false, skills: [] })) denied(() => s.agents.update(id, { [k]: v }), `agents.${k}`)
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
const keyRe = (keys: readonly string[]) => new RegExp(`[{,]\\s*(?:${keys.join('|')})\\s*[:,}]|autonomyPatch`)

// A file runs with the ctx of the plugin whose folder holds it (a cross-plugin import is a call into that plugin), so each file is judged by its OWNER's capabilities, not its importer's.
// `.gate` counts only as ctx.gate: a member call or the bare object. A field called "gate" (a routine's gate script, an object spread) is not the capability.
const GATE_MEMBERS = 'ask|settle|cancel|skip|isPending|pendingCard|chatRuleHit|taskGrantOk|runOwnerTool'
const GATE_USE = new RegExp(`(?<!approvals)\\.gate\\??\\.(?:${GATE_MEMBERS})\\b|(?:\\bctx|\\.ctx)\\.gate\\b`)
/**
 * Reads the scan flags that are safe because the call site holds the RAW ctx, not a plugin's scoped one. Key: "<file relative to plugins/> | <trimmed line>".
 * The list may only shrink: a hit that is not here fails, and an entry that no longer hits fails too (delete it).
 */
const RAW_CTX_SITES: Record<string, string> = {
  'mac/tools.ts | let needsLocal = ctx.approvals.ownerSaidLocal(c.t.mSessionId) ? \'you asked for it\' : undefined':
    'inside ToolDef.prepare, which loop.ts calls with the loop\'s raw ctx ({ ctx, t, turn, signal }); read-only',
  'routines/triggers.ts | if (n - last <= SLEEP_GAP_MS && !ctx.approvals.waitingFor(agent.id)) awakeMs += n - last':
    'ctx.triggers is built by createCtx with the raw ctx (ctx.ts: new Triggers(ctx)); pinned by the probe below; read-only',
  'code-mcp/agentadd.ts | const g = await ctx.gate.ask({':
    'the file sits in code-mcp but its only importer is claude-code/browsermcp.ts, which calls it with the claude-code ctx, and claude-code holds the gate capability',
}
function scanClosure(): { hits: string[]; keys: Set<string> } {
  const hits: string[] = []
  const keys = new Set<string>()
  const files = new Set(BUILTIN.flatMap((m) => (m.id !== 'core' && fs.existsSync(path.join(here, m.id)) ? closureOf(path.join(here, m.id)) : [])))
  for (const f of files) {
    const rel = path.relative(here, f)
    const dir = rel.split(path.sep)[0]!
    if (dir === 'core') continue // core is the kernel: it gets the raw ctx
    const owner = BUILTIN.find((m) => m.id === dir)
    for (const [n, l] of codeLines(f)) {
      const key = `${rel} | ${l.trim()}`
      const at = `${rel}:${n}`
      const add = (why: string) => { keys.add(key); if (!RAW_CTX_SITES[key]) hits.push(`${at} ${why}`) }
      if (/(?<!rawCtx\([\w.]+\))\.approvals\b/.test(l)) add('reads .approvals (kernel-only)')
      if (GATE_USE.test(l) && !owner?.capabilities?.includes('gate')) add(`reads ctx.gate, and ${dir} lacks the gate capability`)
      if (new RegExp(`${CTX}\\.bridge\\b`).test(l) && !owner?.capabilities?.includes('host_shell')) add(`reads ctx.bridge, and ${dir} lacks host_shell`)
      if (new RegExp(`${CTX}\\.vault\\b(?!\\??\\.scrubAll)(?!\\s*=[^=])`).test(l) && !owner?.capabilities?.includes('vault:resolve')) add(`reads ctx.vault beyond scrubAll, and ${dir} lacks vault:resolve`)
    }
  }
  return { hits, keys }
}

test('(e) every file in a plugin closure only touches approvals, gate, bridge and vault its owning plugin is allowed to; raw-ctx call sites are a named, shrink-only list', () => {
  const { hits, keys } = scanClosure()
  assert.deepEqual(hits, [])
  assert.deepEqual(Object.keys(RAW_CTX_SITES).filter((k) => !keys.has(k)), [], 'stale allow-list entry: the site no longer hits, delete it')
  for (const [k, why] of Object.entries(RAW_CTX_SITES)) assert.ok(why.length > 20, `${k}: a reason is required`)
})

test('(e) probes: the sites that read kernel-only state run with the raw ctx or reach it through rawCtx, so a scoped plugin ctx never throws', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const bot = BUILTIN.find((m) => m.id === 'botcomputer')!
    const scoped = scopeCtx(ctx, bot)
    assert.throws(() => scoped.approvals, PluginScopeError) // the premise: a scoped ctx cannot read approvals
    // botcomputer's tick job and digest route call buildDigest/postDigest with the scoped ctx
    assert.doesNotThrow(() => buildDigest(scoped, ctx.agents.ensureMain().id, 0))
    // the routines scheduler's cap timer reads ctx.approvals.waitingFor: Triggers holds the raw ctx, never a scoped one
    assert.equal((ctx.triggers as unknown as { ctx: unknown }).ctx, ctx)
    assert.equal((ctx.triggers as unknown as { ctx: unknown }).ctx, rawCtx(ctx))
    // mac's prepare reads ctx.approvals.ownerSaidLocal: the loop hands prepare its own raw ctx
    assert.match(fs.readFileSync(path.join(here, '..', 'loop.ts'), 'utf8'), /def\.prepare\(input, \{ ctx, t, turn, signal \}\)/)
    // code-mcp/agentadd.ts reads ctx.gate for claude-code (it is the only importer): the importer holds the capability
    const importers = BUILTIN.filter((m) => fs.existsSync(path.join(here, m.id))).flatMap((m) => tsFiles(path.join(here, m.id)).filter((f) => /from '\.\.\/code-mcp\/agentadd\.js'/.test(fs.readFileSync(f, 'utf8'))).map((f) => `${m.id}/${path.basename(f)}`))
    assert.deepEqual(importers, ['claude-code/browsermcp.ts'])
    assert.ok(BUILTIN.find((m) => m.id === 'claude-code')!.capabilities?.includes('gate'))
  } finally { cleanup() }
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

// Typed: `satisfies` fails `pnpm typecheck` when a hook's name or shape changes.
test('a plugin may say why the server is not ready and which version its data has; neither changes what Bots or clients see', () => {
  let asked = 0
  const base = { id: 'probe', name: 'p', icon: 'x', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: true } satisfies PluginManifest
  const full = { ...base, id: 'probe2', dataVersion: 2, ready: (c) => { asked++; return c.cfg.dataRoot ? 'The disk is almost full.' : undefined } } satisfies PluginManifest
  assert.doesNotThrow(() => checkDeclarations([base, full]))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [base, full])
  try {
    assert.deepEqual(ctx.plugins.status(full), { state: 'ready' }, 'a reason is about the server; Bots keep the plugin')
    assert.deepEqual({ ...ctx.plugins.info(full), id: 'probe' }, ctx.plugins.info(base))
    assert.equal(asked, 0)
  } finally { cleanup() }
})
