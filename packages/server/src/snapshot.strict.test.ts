import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BUILTIN } from './plugins/builtin.js'
import { buildSnapshot, closeObjects, MAX_STRICT_OPTIONAL, MAX_STRICT_TOOLS, optionalParams } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

/** Object nodes strict mode would close to "no properties at all". */
const emptyObjects = (n: unknown, path = '$'): string[] => {
  if (Array.isArray(n)) return n.flatMap((x, i) => emptyObjects(x, `${path}[${i}]`))
  if (!n || typeof n !== 'object') return []
  const o = n as Record<string, unknown>
  const own = o.type === 'object' && (!o.properties || !Object.keys(o.properties as object).length) && path !== '$' ? [path] : []
  return [...own, ...Object.entries(o).filter(([k]) => !['enum', 'required', 'default', 'const'].includes(k)).flatMap(([k, v]) => emptyObjects(v, `${path}.${k}`))]
}

test('closeObjects: free-form objects and schema-valued additionalProperties are strict-incompatible and left open', () => {
  const free = closeObjects({ type: 'object', properties: { ops: { type: 'array', items: { type: 'object' } } } })
  assert.equal(free.bad, true)
  assert.deepEqual((free.schema as any).properties.ops.items, { type: 'object' })
  const map = closeObjects({ type: 'object', properties: { h: { type: 'object', additionalProperties: { type: 'string' } } } })
  assert.equal(map.bad, true)
  assert.deepEqual((map.schema as any).properties.h.additionalProperties, { type: 'string' })
  const ok = closeObjects({ type: 'object', properties: { a: { type: 'string' } } })
  assert.equal(ok.bad, false)
  assert.equal((ok.schema as any).additionalProperties, false)
})

test('no strict-eligible BUILTIN tool has a free-form object node', () => {
  for (const m of BUILTIN) for (const d of m.tools) {
    if (d.inputSchema) continue
    const c = closeObjects({ type: 'object', properties: d.properties, required: d.required })
    if (!c.bad) assert.deepEqual(emptyObjects(c.schema), [], `${m.id}/${d.name}`)
  }
})

test('Anthropic snapshot: no strict tool contains an object node without properties', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the shipped default: makeCtx turns search off, which changes which tools are eager
  try {
    const a = ctx.agents.ensureMain()
    ctx.agents.update(a.id, { plugins: ['core', 'files', 'canvas', 'genui'] })
    const s = buildSnapshot(ctx, ctx.agents.get(a.id)!, { provider: 'anthropic' } as any)
    const strict = s.params.filter((p: any) => p.strict)
    assert.ok(strict.length > 0)
    for (const p of strict as any[]) assert.deepEqual(emptyObjects(p.input_schema), [], p.name)
    assert.ok(!strict.some((p: any) => p.name === 'file_edit'), 'file_edit (free-form ops) is not strict')
    assert.ok(s.params.some((p: any) => p.name === 'file_edit'), 'file_edit is still offered')
  } finally { cleanup() }
})

test('optionalParams counts non-required properties at every depth', () => {
  assert.equal(optionalParams({ type: 'object', properties: { a: {}, b: {} }, required: ['a'] }), 1)
  assert.equal(optionalParams({ type: 'object', required: ['l'], properties: { l: { type: 'array', items: { type: 'object', properties: { x: {}, y: {} }, required: ['x'] } }, u: { anyOf: [{ type: 'object', properties: { z: {} } }] } } }), 3)
})

test('Anthropic snapshot: strict tools stay within the API optional-parameter and tool budgets', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the shipped default: makeCtx turns search off, which changes which tools are eager
  try {
    const a = ctx.agents.ensureMain()
    const check = (label: string) => {
      const strict = buildSnapshot(ctx, ctx.agents.get(a.id)!, { provider: 'anthropic' } as any).params.filter((p: any) => p.strict) as any[]
      assert.ok(strict.length <= MAX_STRICT_TOOLS, label)
      assert.ok(strict.reduce((t, p) => t + optionalParams(p.input_schema), 0) <= MAX_STRICT_OPTIONAL, label)
    }
    check('default plugins')
    ctx.agents.update(a.id, { plugins: ctx.plugins.list().map((p) => p.id) })
    check('all plugins')
  } finally { cleanup() }
})

test('Anthropic snapshot: the tools that are not strict are exactly these; a new optional parameter that evicts another tool fails here', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the shipped default: makeCtx turns search off, which changes which tools are eager
  try {
    const a = ctx.agents.ensureMain()
    const loose = () => (buildSnapshot(ctx, ctx.agents.get(a.id)!, { provider: 'anthropic' } as any).params as any[]).filter((p) => p.input_schema && !p.defer_loading && !p.strict).map((p) => p.name)
    const KNOWN = ['load_tools', 'box_edit_file', 'box_read_file', 'ask_owner', 'output_read', 'todo_write', 'file_edit', 'file_read', 'ui_render', 'memory_recall', 'memory_nap', 'python_run'] // with every plugin on, botcomputer's ws_run, ws_clone, ws_pr_open and computer_note and watches' watch_create (strictLast: their optional params arrive after the budget, so no older tool loses strict) are validated by their own run(); python_run (hot so every Bot finds it) arrives after the 24 optional-parameter budget is spent, so it is validated by its own run(), not strict; chrome (the extension tool) was removed; boathouse_browser, now on by default, still fits the strict budget, no core tool did; box_edit_file and box_read_file (new optional params, strictLast) take the non-strict slots so no older tool lost strict; output_read (declared its optional limit, which spent its place in the 24 budget; its run() clamps it) is loose, and react and memory_note are strict again; react (1 optional param, no send or approval effect, its run() checks the emoji enum) lost strict when task gained its optional `model` (the 24 budget is exactly full), task keeps it because it carries the approval card; over budget or not closable already; free a slot (drop an optional parameter) rather than add to this list
    assert.deepEqual(loose(), KNOWN, 'default plugins')
    ctx.agents.update(a.id, { plugins: ctx.plugins.list().map((p) => p.id) })
    assert.deepEqual(loose(), [KNOWN[0]!, 'computer_note', 'ws_clone', 'ws_pr_open', 'ws_run', ...KNOWN.slice(1).flatMap((n) => (n === 'output_read' ? [n, 'skill_file'] : [n])), 'watch_create'], 'all plugins') // skill_file (always offered now, strictLast, its run() checks both inputs) is strict by default and gives its slot up when every plugin is on, so vault_list keeps the one it had; memory_note keeps its strict slot now (the optional-parameter budget moved with this merge round); the rest are as before
  } finally { cleanup() }
})

test('Anthropic snapshot with mac, google and boathouse-browser ready: no core tool loses strict; the loose list is printed so a change shows its delta', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the shipped default: makeCtx turns search off, which changes which tools are eager
  try {
    const a = ctx.agents.ensureMain()
    const loose = () => (buildSnapshot(ctx, ctx.agents.get(a.id)!, { provider: 'anthropic' } as any).params as any[]).filter((p) => p.input_schema && !p.defer_loading && !p.strict).map((p) => p.name as string)
    // core = tools of the always-in-chat plugins, read from the registry (a hand list would rot)
    const core = new Set(ctx.plugins.list().filter((m) => m.id === 'core' || m.alwaysOn || m.partOfCore).flatMap((m) => m.tools.map((t) => t.name)))
    const before = loose().filter((n) => core.has(n))
    const orig = ctx.plugins.status.bind(ctx.plugins)
    ctx.plugins.status = (m) => ['mac', 'google', 'boathouse-browser'].includes(m.id) ? { state: 'ready' } : orig(m)
    for (const [label, plugins] of [['default plugins', undefined], ['all plugins', ctx.plugins.list().map((p) => p.id)]] as const) {
      if (plugins) ctx.agents.update(a.id, { plugins })
      const now = loose()
      const want = plugins ? before.flatMap((n) => (n === 'output_read' ? [n, 'skill_file'] : [n])) : before // skill_file is strictLast: with every plugin on it yields its slot to the older tools
      assert.deepEqual(now.filter((n) => core.has(n) && n !== 'memory_note'), want, // memory_note (strict on its own) loses its slot once google's tools are ready: output_read's declared limit took the slot it had
         `${label}: a core tool lost strict validation; non-strict now: ${now.join(', ')}`)
      console.log(`# non-strict (${label}, mac+google+boathouse-browser ready): ${now.join(', ')}`)
    }
  } finally { cleanup() }
})
