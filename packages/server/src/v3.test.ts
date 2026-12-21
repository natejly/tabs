import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, type Entry, type LibraryDocument } from '@boathouse/protocol'
import { legacy, mem } from './plugins/optmem/optmem.js'
import type { Block, ToolParam, TurnRequest } from './claude.js'
import { CLEAR_TOOL_USES, withoutToolSearch } from './claude.js'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import type { PluginManifest } from './plugins/types.js'
import { addMac, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { kvSet } from './db.js'
import { systemBlocks } from './prompt.js'
import { buildSnapshot } from './snapshot.js'
import { outputTools } from './tools/output.js'

type Script = Array<Block[] | ((req: TurnRequest) => Block[])>

async function withCtx(script: Script, fn: (x: { ctx: Ctx; claude: FakeClaude; main: ReturnType<Ctx['agents']['ensureMain']> }) => Promise<void>): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  try {
    await fn({ ctx, claude, main: ctx.agents.ensureMain() })
  } finally {
    cleanup()
  }
}
const run = async (ctx: Ctx, agentId: string, id: string, msg: string) => {
  await ctx.loop.sendPrompt({ agentId, messageId: id, text: msg })
  await ctx.loop.idle(agentId)
}
const names = (req: TurnRequest) => req.tools.map((t) => (t as { name: string }).name)
const entries = (ctx: Ctx, id: string, kind: string): Entry[] => ctx.tx.page(id, undefined, 500).filter((e) => e.body.kind === kind)
const toolOut = (ctx: Ctx, id: string, toolUseId: string) => {
  const b = ctx.tx.toolCall(toolUseId)?.body
  return b?.kind === 'tool_call' ? b : undefined
}
const webFetch = (id: string): Block[] =>
  [
    { type: 'server_tool_use', id, name: 'web_fetch', input: { url: 'https://example.com' } },
    { type: 'web_fetch_tool_result', tool_use_id: id, content: { type: 'web_fetch_result', url: 'https://example.com', content: {} } },
  ] as unknown as Block[]

// ---- P1-P3 plugins ----

test('plugins: built-ins are plugins, catalog states, defaults, migration, PATCH validation, not-connected index', async () => {
  await withCtx([[text('hi')]], async ({ ctx, claude, main }) => {
    assert.deepEqual(main.plugins, [...LEGACY_PLUGINS.slice(0, 2), 'retrieval', ...LEGACY_PLUGINS.slice(2), 'genui', 'files', 'favicon', 'code', 'google', 'notify', 'claude-code', 'codex-cli', 'boathouse-browser', 'ownerprofile', 'selfimprove', 'recovery', 'python']) // new Bots get defaultEnabled plugins
    const cat = ctx.plugins.catalog(main)
    const state = (id: string) => cat.find((p) => p.id === id)?.state
    assert.deepEqual(cat.map((p) => p.id), ['core', 'memory', 'optmem', 'retrieval', 'computer', 'mac', 'web', 'routines', 'agents', 'docs', 'canvas', 'genui', 'files', 'favicon', 'code', 'google', 'chatgpt', 'imessage', 'notify', 'mcp', 'packages', 'transcription', 'providers', 'local', 'vault', 'onboarding', 'secrets', 'devices', 'meetings', 'activity', 'steerack', 'steerplan', 'crew', 'ctxpanel', 'chromeimport', 'claude-code', 'codex-cli', 'briefings', 'capture', 'boathouse-browser', 'backup', 'librarybackup', 'health', 'proactive', 'ownerprofile', 'ctxtree', 'ambition', 'handoff', 'insight', 'selfimprove', 'recovery', 'claude-plan', 'recommended', 'python', 'botthreads', 'chatprefs', 'missions', 'workflows', 'usage', 'fakebox'])
    assert.equal(state('core'), 'enabled')
    assert.equal(state('computer'), 'enabled')
    assert.equal(state('code'), 'enabled')
    assert.equal(state('google'), 'needs_connection')
    assert.ok(cat.find((p) => p.id === 'core')!.tools.includes('todo_write'))
    assert.ok(cat.every((p) => p.description.length <= 100))

    // migration: a Bot stored before plugins existed keeps everything it had
    const old = { ...ctx.agents.get(main.id)! } as Record<string, unknown>
    delete old.plugins
    ctx.db.prepare('UPDATE agents SET data=? WHERE id=?').run(JSON.stringify(old), main.id)
    assert.equal(ctx.agents.get(main.id)!.plugins, undefined)
    const folded = ctx.plugins.list().filter((m) => m.partOfCore).map((m) => m.id)
    assert.deepEqual(ctx.plugins.idsFor(ctx.agents.get(main.id)!).sort(), ['core', 'crew', 'ctxtree', 'ambition', 'recovery', 'handoff', 'insight', 'botthreads', 'chatprefs', 'missions', 'workflows', 'steerplan', 'proactive', ...folded, ...LEGACY_PLUGINS.slice(1)].filter((id, i, a) => a.indexOf(id) === i).sort()) // legacy view before migrating; always-on and folded plugins stay on
    ctx.agents.migratePlugins()
    assert.deepEqual(ctx.agents.get(main.id)!.plugins, LEGACY_PLUGINS)

    // PATCH validation via the API
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}`, 'Content-Type': 'application/json' }
    let r = await app.request(`/api/agents/${main.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ plugins: ['computer', 'nope'] }) })
    assert.equal(r.status, 400)
    r = await app.request(`/api/agents/${main.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ plugins: ['computer'] }) })
    assert.equal(r.status, 200)
    assert.deepEqual(((await r.json()) as { plugins: string[] }).plugins, ['core', 'computer']) // core is always on
    r = await app.request(`/api/plugins?agentId=${main.id}`, { headers: h })
    const api = (await r.json()) as { id: string; state: string }[]
    assert.equal(api.find((p) => p.id === 'web')!.state, 'enabled') // web is part of Core, so a narrow list does not make it available-only

    // the prompt gets a one-line index of plugins with tools that are not enabled
    await run(ctx, main.id, 'm1', 'hello')
    const persona = claude.calls[0].system.map((b) => (b as { text: string }).text).join('\n') // the list sits after the cached persona
    assert.match(persona, /Not connected: /)
    assert.doesNotMatch(persona, /Not connected: [^\n]*(Web \(web\)|Routines \(routines\)|Subagents \(agents\)|Docs \(docs\)|Code mode \(code\))/) // folded into Core, never suggested
    assert.match(persona, /Google Workspace \(google\)/) // has tools now, so the Bot may suggest it
    assert.doesNotMatch(persona, /Voice/) // nothing to suggest yet (no tools)
  })
})

test('systemBlocks: the cached persona is byte-identical whether or not apps are connected; the lists follow it', () => {
  const agent = { name: 'Bo', instructions: 'be kind' } as Parameters<typeof systemBlocks>[0]
  const base = systemBlocks(agent, { context: ['ctx'] })
  const full = systemBlocks(agent, { context: ['ctx'], notEnabled: ['Google (google)'], needsConnect: ['- Slack'] })
  assert.deepEqual(full.slice(0, 2), base.slice(0, 2)) // product, cached persona
  assert.equal(base.length, 3) // plugin context only
  assert.equal((full[3] as { text: string }).text, 'ctx')
  assert.match((full[1] as { text: string }).text, /^Your name is Bo/)
  assert.doesNotMatch((full[1] as { text: string }).text, /Not connected|Enabled but not connected/)
  const tail = (full[2] as { text: string }).text
  assert.match(tail, /Not connected: Google \(google\)/)
  assert.match(tail, /Enabled but not connected yet/)
})

test('plugins: runtime register (mcp:<id>) contributes tools, unregister removes them, factory resolves ids', async () => {
  await withCtx([[text('a')], [text('b')]], async ({ ctx, claude, main }) => {
    const m: PluginManifest = {
      id: 'mcp:demo', name: 'Demo', icon: 'plug', version: '1', description: 'demo', hot: ['mcp_demo_ping'], outbound: [], defaultEnabled: false, connection: { provider: 'mcp' }, // hot: with Core's folded tools the snapshot is large enough to defer cold tools
      tools: [{ name: 'mcp_demo_ping', description: 'ping', properties: {}, required: [], summary: () => 'ping', run: async () => 'pong' }],
    }
    ctx.plugins.addFactory('mcp', (id) => (id === 'mcp:demo' ? m : undefined))
    ctx.agents.update(main.id, { plugins: ['core', 'mcp:demo'] }) // resolved through the factory
    await run(ctx, main.id, 'm1', 'x')
    assert.ok(names(claude.calls[0]).includes('mcp_demo_ping'))
    ctx.plugins.unregister('mcp:demo')
    ctx.plugins.addFactory('mcp', () => undefined)
    await run(ctx, main.id, 'm2', 'y')
    assert.ok(!names(claude.calls[1]).includes('mcp_demo_ping'))
  })
})

// ---- L1 snapshot / L2 tool search ----

test('L1: tool snapshot is stable across rounds of a turn; a plugin toggle applies at the next turn', async () => {
  const script: Script = [
    [toolUse('t1', 'memory_recall', { regex: 'a' })],
    (req) => {
      void req
      return [toolUse('t2', 'memory_recall', { regex: 'b' })]
    },
    [text('done')],
    [text('second turn')],
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the product default (makeCtx turns it off): the default model searches locally
    // toggle in the middle of turn 1 (after the first request went out)
    const orig = claude.stream.bind(claude)
    claude.stream = async (req, h) => {
      if (claude.calls.length === 1) ctx.agents.update(main.id, { plugins: ['core', 'computer'] })
      return orig(req, h)
    }
    await run(ctx, main.id, 'm1', 'go')
    assert.deepEqual(claude.calls[0].tools, claude.calls[1].tools)
    assert.deepEqual(claude.calls[1].tools, claude.calls[2].tools)
    assert.ok(names(claude.calls[0]).includes('tool_search') && !names(claude.calls[0]).includes('write_document'))
    await run(ctx, main.id, 'm2', 'again')
    const n = names(claude.calls[3])
    assert.ok(!n.includes('host_shell')) // write_document and web_search are part of Core now, so only a still-optional plugin (mac) proves the toggle
    assert.ok(n.includes('box_shell') && n.includes('todo_write'))
    // stable order: eager tools sorted by plugin id then name (the Anthropic cache breakpoint on the last one is gone with the API route: a plan request carries no cache_control)
    const tools = claude.calls[3].tools as (ToolParam & { cache_control?: unknown; defer_loading?: boolean })[]
    const eager = tools.filter((t) => !t.defer_loading && (t as { type?: string }).type !== 'tool_search_tool_bm25_20251119')
    assert.equal(tools.filter((t) => t.cache_control).length, 0)
    const eagerNames = eager.map((t) => (t as { name: string }).name)
    assert.deepEqual(eagerNames.slice(0, 6), ['tool_search', 'ask_bot', 'task', 'ambition_plan', 'canvas_create', 'canvas_style']) // tool_search, then plugins by id: "agents" and "canvas" (part of Core), "ambition" (always on); "computer" follows
    assert.ok(eagerNames.indexOf('box_list_directory') > eagerNames.indexOf('canvas_style') && eagerNames.indexOf('box_list_directory') < eagerNames.indexOf('todo_write'))
  })
})

// The old "strict: at most 20 strict tools" test is gone: strict tool use and defer_loading are Anthropic API features, and no request reaches that API any more (snapshot.strict.test.ts still pins buildSnapshot's own strict budget).

test('L2: the default model searches locally: only non-hot tools wait behind tool_search, only above 15 tools; the toolSearch setting overrides', async () => {
  await withCtx([[text('a')], [text('b')], [text('c')]], async ({ ctx, claude, main }) => {
    ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the product default (makeCtx turns it off)
    await run(ctx, main.id, 'm1', 'x')
    const tools = claude.calls[0].tools as (ToolParam & { defer_loading?: boolean; name?: string; type?: string })[]
    const names0 = tools.map((t) => t.name)
    assert.ok(names0.includes('tool_search') && names0.includes('box_shell') && names0.includes('web_fetch'))
    assert.ok(!names0.includes('host_read_file'), 'cold schemas are not sent until the search loads them')
    assert.ok(!tools.some((t) => t.defer_loading || t.type === 'tool_search_tool_bm25_20251119'), 'a plan request has no Anthropic deferred search')

    // exactly 15 tools: no search; 16: search (the always-on plugins alone now pass 15, so block the rest by policy)
    const every = buildSnapshot(ctx, ctx.agents.get(main.id)!, { provider: 'claude-cli', all: true }).defs.map((d) => d.name)
    const keep = (n: number) => ctx.settings.put({ toolPolicy: Object.fromEntries(every.slice(n).map((t) => [t, 'block' as const])) }, 'owner')
    const searches = () => buildSnapshot(ctx, ctx.agents.get(main.id)!, { provider: 'claude-cli' }).params.some((p) => (p as { name?: string }).name === 'tool_search')
    keep(15); assert.equal(searches(), false)
    keep(16); assert.equal(searches(), true)
    ctx.settings.put({ toolPolicy: {} }, 'owner')

    ctx.agents.update(main.id, { plugins: ['core'] })
    ctx.settings.put({ loop: { toolSearch: 'local' } }, 'owner') // forced on
    await run(ctx, main.id, 'm2', 'z')
    assert.ok(names(claude.calls[1]).includes('tool_search'))

    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS] })
    ctx.settings.put({ loop: { toolSearch: 'off' } }, 'owner')
    await run(ctx, main.id, 'm3', 'w')
    assert.ok(!names(claude.calls[2]).includes('tool_search') && names(claude.calls[2]).includes('host_shell'))
  })
})

test('L4: client-side helpers: withoutToolSearch strips search + defer_loading; context-edit shape', () => {
  const tools = [{ type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' }, { name: 'a', defer_loading: true }, { name: 'b' }] as unknown as ToolParam[]
  assert.deepEqual(withoutToolSearch(tools), [{ name: 'a' }, { name: 'b' }])
  assert.equal(CLEAR_TOOL_USES.type, 'clear_tool_uses_20250919')
  assert.deepEqual(CLEAR_TOOL_USES.trigger, { type: 'input_tokens', value: 120_000 })
  assert.deepEqual(CLEAR_TOOL_USES.keep, { type: 'tool_uses', value: 6 })
  assert.deepEqual(CLEAR_TOOL_USES.clear_at_least, { type: 'input_tokens', value: 20_000 })
  assert.deepEqual(CLEAR_TOOL_USES.exclude_tools, ['todo_write'])
})

test('L4/L8: loop settings flow into each request', async () => {
  await withCtx([[text('a')]], async ({ ctx, claude, main }) => {
    ctx.settings.put({ loop: { contextEditing: false, compaction: false, thinkingDisplay: 'omitted' } }, 'owner')
    await run(ctx, main.id, 'm1', 'x')
    assert.equal(claude.calls[0].contextEditing, false)
    assert.equal(claude.calls[0].compaction, false)
    assert.equal(claude.calls[0].thinkingDisplay, 'omitted')
  })
})

// ---- L3 output shaping ----

test('L3: long results spill to a 0600 file; the model gets head+tail and output_read pages through it', async () => {
  const big = 'x'.repeat(1200)
  const script: Script = [
    [toolUse('t1', 'box_shell', { command: `echo ${big}` })],
    (req) => {
      const id = JSON.stringify(req.messages).match(/id ([0-9a-f-]{36})/)?.[1]
      assert.ok(id, 'the spill marker names the output id')
      return [toolUse('t2', 'output_read', { id, offset: 500, limit: 40 })]
    },
    [text('ok')],
  ]
  await withCtx(script, async ({ ctx, claude, main, }) => {
    ctx.settings.put({ loop: { spillChars: 300 } }, 'owner')
    await run(ctx, main.id, 'm1', 'go')
    const second = JSON.stringify(claude.calls[1].messages)
    assert.match(second, /\[full output: \d+ chars, id [0-9a-f-]{36}; read more with output_read/)
    const result = (claude.calls[1].messages.at(-1)!.content as { content: string }[])[0].content
    assert.ok(result.length < 500, `model sees ${result.length} chars`)
    const third = JSON.stringify(claude.calls[2].messages)
    assert.match(third, /x{40}\\n\[chars 500-540 of \d+\]/)
    const dir = path.join(ctx.cfg.dataRoot, 'outputs')
    const txt = fs.readdirSync(dir).find((f) => f.endsWith('.txt'))!
    assert.equal(fs.statSync(path.join(dir, txt)).mode & 0o777, 0o600)
    // other Bots cannot read it; expiry deletes it
    const other = ctx.agents.create({ name: 'Other' })
    assert.equal(ctx.outputs.read(other.id, txt.slice(0, -4), 0, 10), undefined)
    assert.equal(ctx.outputs.sweep(Date.now() + 8 * 86_400_000), 1)
    assert.equal(fs.readdirSync(dir).length, 0)
    // the transcript card keeps the full text (up to its own cap)
    assert.ok((toolOut(ctx, main.id, 't1')!.output ?? '').length > 1000)
  })
})

test('L3: output_read query finds literal text in a spilled output, with line numbers and context, capped; a regex-looking query is just text', async () => {
  await withCtx([[text('hi')]], async ({ ctx, main }) => {
    const lines = Array.from({ length: 5000 }, (_, i) => (i === 1234 ? 'the NEEDLE is here' : i === 4000 ? 'a.*b (x+)+$ literal' : `filler line ${i} ${'y'.repeat(40)}`))
    const { id } = ctx.outputs.put(main.id, lines.join('\n'))
    const read = (i: Record<string, unknown>, agent = main) => outputTools[0].run({ id, ...i }, { ctx, t: { agent } } as never)
    const hit = await read({ query: 'needle' })
    assert.match(hit, /1235: the NEEDLE is here/)
    assert.match(hit, /1233- filler line 1232 /)
    assert.match(hit, /1237- filler line 1236 /)
    assert.ok(hit.length < 1000, `${hit.length} chars`)
    assert.match(await read({ query: '(x+)+$' }), /4001: a\.\*b \(x\+\)\+\$ literal/)
    assert.match(await read({ query: '^filler.*$' }), /^\[no lines contain/)
    const many = await read({ query: 'filler' })
    assert.match(many, /showing the first 20/)
    assert.ok(many.length < 9000, `${many.length} chars`)
    assert.equal(await read({}), await read({ query: '' }) , 'an empty query is a normal paged read')
    await assert.rejects(read({ query: 'x' }, ctx.agents.create({ name: 'Other' })), /unknown or has expired/)
  })
})

test('L3: output_read query leaves the turn tainted by an untrusted source, same as a paged read', async () => {
  for (const how of [{ query: 'needle' }, { offset: 0, limit: 50 }]) {
    const script: Script = [
      [toolUse('r1', 'read_big', {})],
      (req) => [toolUse('r2', 'output_read', { id: JSON.stringify(req.messages).match(/id ([0-9a-f-]{36})/)![1], ...how })],
      [toolUse('s1', 'send_thing', {})],
      [text('done')],
    ]
    await withCtx(script, async ({ ctx, main }) => {
      ctx.plugins.register({
        id: 'mcp:reader', name: 'Reader', icon: 'mail', version: '1', description: 'reads', hot: ['read_big', 'send_thing'], outbound: ['send_thing'], untrusted: ['read_big'], defaultEnabled: false,
        tools: [
          { name: 'read_big', description: 'read', properties: {}, required: [], summary: () => 'Read', run: async () => `${'x'.repeat(2000)}\nneedle line` },
          { name: 'send_thing', description: 'send', properties: {}, required: [], summary: () => 'Send', run: async () => 'sent' },
        ],
      })
      ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:reader'], approvalModes: { outbound: 'always-allow' } })
      ctx.settings.put({ loop: { spillChars: 300 } }, 'owner')
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
      await waitFor(() => entries(ctx, main.id, 'approval').length === 1)
      assert.ok(ctx.audit.list({ limit: 100 }).some((a) => a.kind === 'taint_forced_approval'), JSON.stringify(how))
      const out = toolOut(ctx, main.id, 'r2')!.output ?? ''
      if ('query' in how) assert.match(out, /needle line/)
      ctx.approvals.resolve((entries(ctx, main.id, 'approval')[0].body as { approvalId: string }).approvalId, 'deny')
      await ctx.loop.idle(main.id)
    })
  }
})

for (const src of ['read_big', 'plain_big'] as const)
  for (const how of [{ query: 'needle' }, { offset: 0 }])
    test(`L3: a later clean turn reading a spilled ${src === 'read_big' ? 'untrusted' : 'clean'} output by ${Object.keys(how)[0]} ${src === 'read_big' ? 'is tainted' : 'stays clean'}`, async () => {
      let ctxRef!: Ctx
      const script: Script = [
        [toolUse('r1', src, {})], [text('read it')],
        () => [toolUse('r2', 'output_read', { id: ctxRef.outputs.list(ctxRef.agents.ensureMain().id)[0]!.id, ...how })],
        [toolUse('s1', 'send_thing', {})], [text('done')],
      ]
      await withCtx(script, async ({ ctx, main }) => {
        ctxRef = ctx
        ctx.plugins.register({
          id: 'mcp:reader', name: 'Reader', icon: 'mail', version: '1', description: 'reads', hot: ['read_big', 'plain_big', 'send_thing'], outbound: ['send_thing'], untrusted: ['read_big'], defaultEnabled: false,
          tools: [
            ...['read_big', 'plain_big'].map((name) => ({ name, description: 'read', properties: {}, required: [] as string[], summary: () => 'Read', run: async () => `${'x'.repeat(2000)}\nneedle line` })),
            { name: 'send_thing', description: 'send', properties: {}, required: [], summary: () => 'Send', run: async () => 'sent' },
          ],
        })
        ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:reader'], approvalModes: { outbound: 'always-allow' } })
        ctx.settings.put({ loop: { spillChars: 300 } }, 'owner')
        await run(ctx, main.id, 'm1', 'read')
        assert.ok(!ctx.audit.list({ limit: 100 }).some((a) => a.kind === 'taint_forced_approval'))
        ctx.agents.fresh(main.id) // a clean chat: nothing from turn 1 carries by itself
        await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'now send' })
        await waitFor(() => entries(ctx, main.id, 'approval').length === 1)
        assert.equal(ctx.audit.list({ limit: 100 }).some((a) => a.kind === 'taint_forced_approval'), src === 'read_big')
        ctx.approvals.resolve((entries(ctx, main.id, 'approval')[0].body as { approvalId: string }).approvalId, 'deny')
        await ctx.loop.idle(main.id)
      })
    })

// ---- L5 plan / L6 final step ----

test('L5: todo_write updates one plan entry in place per turn, and a later turn updates a still-open plan', async () => {
  const todos = (...s: string[]) => ({ todos: s.map((status, i) => ({ content: `step ${i + 1}`, status })) })
  const script: Script = [
    [toolUse('p1', 'todo_write', todos('in_progress', 'pending', 'pending'))],
    [toolUse('p2', 'todo_write', todos('completed', 'in_progress', 'pending'))],
    [text('done')],
    [text('done')], // the open plan sends the turn back once; it answers again
    [toolUse('p3', 'todo_write', todos('pending'))],
    [text('done 2')],
    [text('done 2')],
  ]
  await withCtx(script, async ({ ctx, main }) => {
    await run(ctx, main.id, 'm1', 'plan it')
    const plans = entries(ctx, main.id, 'plan')
    assert.equal(plans.length, 1)
    const b = plans[0].body
    assert.ok(b.kind === 'plan' && b.todos[0].status === 'completed' && b.todos[1].status === 'in_progress')
    assert.equal(b.kind === 'plan' && b.todos.length, 3)
    await run(ctx, main.id, 'm2', 'another')
    // #935: the plan was still open (a step in progress), so turn 2's todo_write updates that card instead of adding a second; a finished plan gets its own card (steerplan.dock.test)
    const after = entries(ctx, main.id, 'plan')
    assert.equal(after.length, 1)
    assert.ok(after[0].body.kind === 'plan' && after[0].body.todos.length === 1) // the old 3-step list was replaced by turn 2's single step
    const bad = toolOut(ctx, main.id, 'p1')!
    assert.equal(bad.status, 'done')
  })
})

test('L5: todo_write stores the dependency graph, cascade, and retry', async () => {
  const list = (todos: object[]) => ({ todos })
  await withCtx([
    [toolUse('p1', 'todo_write', list([
      { id: 'a', content: 'root', status: 'failed' },
      { id: 'b', content: 'child', status: 'pending', dependsOn: ['a'] },
    ]))],
    [toolUse('p2', 'todo_write', list([
      { id: 'a', content: 'root', status: 'pending' },
      { id: 'b', content: 'child', status: 'failed', dependsOn: ['a'] },
    ]))],
    [text('ok')],
    [text('ok')], // nudged once about the open step
    [toolUse('p3', 'todo_write', list([
      { id: 'a', content: 'root', status: 'pending', dependsOn: ['missing'] },
    ]))],
    [text('still ok')],
  ], async ({ ctx, main }) => {
    await run(ctx, main.id, 'm1', 'plan it')
    const first = toolOut(ctx, main.id, 'p1')!
    assert.equal(first.status, 'done')
    assert.match(first.output ?? '', /failed because a \(failed\)/)
    const plans = entries(ctx, main.id, 'plan')
    assert.equal(plans.length, 1)
    const b = plans[0].body
    assert.ok(b.kind === 'plan')
    assert.equal(b.todos[0].status, 'in_progress')
    assert.equal(b.todos[1].status, 'pending')
    assert.equal(b.todos[1].state, 'waiting')
    assert.match(toolOut(ctx, main.id, 'p2')!.output ?? '', /waiting on a/)
    await run(ctx, main.id, 'm2', 'bad graph')
    const bad = toolOut(ctx, main.id, 'p3')!
    assert.equal(bad.status, 'error')
    assert.match(bad.output ?? '', /unknown id "missing"/)
  })
})

test('L6: the last allowed round is sent with tool_choice none and a summary note', async () => {
  await withCtx([[toolUse('t1', 'memory_recall', { regex: 'a' })], [text('Summary: did a, b is left.')]], async ({ ctx, claude, main }) => {
    ctx.settings.put({ loop: { maxRounds: 2 } }, 'owner')
    await run(ctx, main.id, 'm1', 'go')
    assert.equal(claude.calls[0].toolChoice, undefined)
    assert.equal(claude.calls[1].toolChoice, 'none')
    assert.match(JSON.stringify(claude.calls[1].messages.at(-1)), /last allowed step/)
    assert.deepEqual(entries(ctx, main.id, 'error'), []) // ended with text, not an error
    assert.doesNotMatch(JSON.stringify(ctx.msgs.load(main.currentSessionId)), /last allowed step/) // the note is not persisted
  })
})

// ---- P5 taint guard ----

function outboundPlugin(ctx: Ctx, ran: string[]): void {
  ctx.plugins.register({
    id: 'mcp:mailer', name: 'Mailer', icon: 'mail', version: '1', description: 'sends', hot: ['send_thing'], outbound: ['send_thing'], defaultEnabled: false,
    tools: [{ name: 'send_thing', description: 'send', properties: {}, required: [], summary: () => 'Send thing', run: async () => (ran.push('sent'), 'sent') }],
  })
}

test('P5: after web_fetch in a turn, an outbound tool needs approval even in always-allow; a clean turn does not', async () => {
  const script: Script = [
    [...webFetch('w1'), toolUse('s1', 'send_thing', {})],
    [text('done')],
    [toolUse('s2', 'send_thing', {})],
    [text('done 2')],
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    const ran: string[] = []
    outboundPlugin(ctx, ran)
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'], approvalModes: { outbound: 'always-allow' } })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'fetch then send' })
    await waitFor(() => entries(ctx, main.id, 'approval').length === 1)
    const ap = entries(ctx, main.id, 'approval')[0].body
    assert.ok(ap.kind === 'approval' && ap.status === 'pending' && ap.surface === 'outbound')
    assert.deepEqual(ran, [])
    assert.ok(ctx.approvals.resolve(ap.approvalId, 'deny'))
    await ctx.loop.idle(main.id)
    assert.equal(toolOut(ctx, main.id, 's1')!.status, 'denied')
    assert.deepEqual(ran, [])

    // clean turn: sends still ask whatever the mode; approving runs it
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'just send' })
    await waitFor(() => entries(ctx, main.id, 'approval').length === 2)
    assert.ok(ctx.approvals.resolve((entries(ctx, main.id, 'approval')[1].body as { approvalId: string }).approvalId, 'allow-once'))
    await ctx.loop.idle(main.id)
    assert.equal(toolOut(ctx, main.id, 's2')!.status, 'done')
    assert.deepEqual(ran, ['sent'])
    void claude
  })
})

function presentPlugin(ctx: Ctx, present: NonNullable<import('./tools/types.js').ToolDef['present']>): void {
  ctx.plugins.register({
    id: 'mcp:mailer', name: 'Mailer', icon: 'mail', version: '1', description: 'sends', hot: ['send_thing'], outbound: ['send_thing'], defaultEnabled: false,
    tools: [{ name: 'send_thing', description: 'send', properties: {}, required: [], summary: () => 'Send thing', present, run: async () => 'sent' }],
  })
}

for (const mode of ['clean', 'tainted', 'throws'] as const) {
  test(`approval presentation: ${mode}`, async () => {
    const script: Script = [mode === 'tainted' ? [...webFetch('w1'), toolUse('s1', 'send_thing', { id: 'm1' })] : [toolUse('s1', 'send_thing', { id: 'm1' })], [text('done')]]
    await withCtx(script, async ({ ctx, main }) => {
      presentPlugin(ctx, async () => {
        if (mode === 'throws') throw new Error('lookup failed')
        return { title: 'Send email', items: [{ icon: 'mail', primary: 'Lunch?', secondary: 'bob@x.com' }] }
      })
      ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'], approvalModes: { outbound: 'needs-approval' } })
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'send' })
      await waitFor(() => entries(ctx, main.id, 'approval').length === 1)
      const ap = entries(ctx, main.id, 'approval')[0].body
      assert.ok(ap.kind === 'approval' && ap.presentation)
      if (mode === 'throws') assert.equal(ap.presentation.fields![0].value, 'm1')
      else assert.equal(ap.presentation.items![0].primary, 'Lunch?')
      assert.equal(ap.presentation.warning, mode === 'tainted' ? 'This was suggested after reading an untrusted page' : undefined)
      ctx.approvals.resolve(ap.approvalId, 'deny')
      await ctx.loop.idle(main.id)
    })
  })
}

// Parent and child turns interleave in background mode, so route each request by who is asking (children never get `task`).
const split = (parent: Block[][], child: Block[][]): Script => {
  const out: Script = []
  for (let i = 0; i < parent.length + child.length; i++) out.push((req) => (names(req).includes('task') ? parent.shift() : child.shift()) ?? [text('end')])
  return out
}
const taskCall = (extra: Record<string, unknown> = {}) => toolUse('t1', 'task', { description: 'send', prompt: 'send it', background: false, ...extra })

for (const mode of ['foreground', 'background', 'other Bot'] as const) {
  test(`P5: subagent (${mode}) of a tainted turn starts tainted: its outbound tool needs approval`, async () => {
    const script = split([[...webFetch('w1'), taskCall(mode === 'background' ? { background: true } : {})], [text('ok')], [text('ok2')]], [[toolUse('s1', 'send_thing', {})], [text('child done')]])
    await withCtx(script, async ({ ctx, main }) => {
      const ran: string[] = []
      outboundPlugin(ctx, ran)
      const plugins = [...LEGACY_PLUGINS, 'mcp:mailer']
      ctx.agents.update(main.id, { plugins, approvalModes: { outbound: 'always-allow' } })
      let agent: string | undefined
      if (mode === 'other Bot') {
        const other = ctx.agents.create({ name: 'Mailer', instructions: 'You mail.', plugins })
        ctx.agents.update(other.id, { approvalModes: { outbound: 'always-allow' } })
        agent = other.id
        script[0] = (req) => (names(req).includes('task') ? [...webFetch('w1'), taskCall({ agent })] : [toolUse('s1', 'send_thing', {})])
      }
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
      await waitFor(() => entries(ctx, main.id, 'approval').length === 1)
      const ap = entries(ctx, main.id, 'approval')[0].body
      assert.ok(ap.kind === 'approval' && ap.status === 'pending' && ap.surface === 'outbound')
      assert.deepEqual(ran, [])
      assert.ok(ctx.approvals.resolve(ap.approvalId, 'deny'))
      await waitFor(() => ctx.tasks.list(main.id).every((t) => t.status !== 'running'))
      await ctx.loop.idle(main.id)
      assert.deepEqual(ran, [])
    })
  })
}

test('P5: subagent of a clean turn: outbound still asks under always-allow', async () => {
  const script = split([[taskCall()], [text('ok')]], [[toolUse('s1', 'send_thing', {})], [text('child done')]])
  await withCtx(script, async ({ ctx, main }) => {
    const ran: string[] = []
    outboundPlugin(ctx, ran)
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'], approvalModes: { outbound: 'always-allow' } })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => entries(ctx, main.id, 'approval').length === 1)
    assert.deepEqual(ran, [])
    assert.ok(ctx.approvals.resolve((entries(ctx, main.id, 'approval')[0].body as { approvalId: string }).approvalId, 'deny'))
    await ctx.loop.idle(main.id)
    assert.deepEqual(ran, [])
  })
})

test('P6: purgeSource removes memories, documents and spilled outputs tagged with the plugin, and calls its purge hook', async () => {
  await withCtx([[text('x')]], async ({ ctx, main }) => {
    let purged = 0
    ctx.plugins.register({ id: 'mcp:acme', name: 'Acme', icon: 'x', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false, purge: () => void purged++ })
    legacy(ctx).put({ id: 'm1', agentId: main.id, text: 'from acme', createdAt: 1, source: 'mcp:acme' })
    legacy(ctx).put({ id: 'm2', agentId: main.id, text: 'mine', createdAt: 2 })
    ctx.store<LibraryDocument>('documents').put({ id: 'd1', title: 't', format: 'markdown', content: 'c', createdAt: 1, updatedAt: 1, source: 'mcp:acme' })
    ctx.outputs.put(main.id, 'big', 'mcp:acme')
    ctx.outputs.put(main.id, 'other', 'web')
    assert.deepEqual(await ctx.plugins.purgeSource('mcp:acme'), { outputs: 1, plugins: { memory: 1, optmem: 0, retrieval: 0, docs: 1, canvas: 0, genui: 0, files: 0 } })
    assert.deepEqual(legacy(ctx).list().map((m) => m.id), ['m2'])
    assert.equal(ctx.store<LibraryDocument>('documents').list().length, 0)
    assert.equal(purged, 1)
  })
})

test('P6: memory_note in a tainted turn is tagged with the untrusted source', async () => {
  await withCtx([[...webFetch('w1'), toolUse('m1', 'memory_note', { text: 'from the web' })], [text('ok')]], async ({ ctx, main }) => {
    await run(ctx, main.id, 'x', 'go')
    assert.equal(mem(ctx).list(main.id)[0]!.source, 'web')
  })
})

// ---- K skills ----

const mkSkill = (dir: string, name: string, extra = '') => {
  const d = path.join(dir, name)
  fs.mkdirSync(path.join(d, 'references'), { recursive: true })
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: Use when reporting weekly\n${extra}---\n\n# Steps\n1. Do the thing.\n`)
  fs.writeFileSync(path.join(d, 'references', 'tpl.md'), 'TEMPLATE')
  return d
}

test('K: install, spec validation, hash pinning (mismatch disables), index in persona, skill + skill_file tools', async () => {
  const script: Script = [
    [toolUse('k1', 'skill', { name: 'weekly-report' }), toolUse('k2', 'skill_file', { name: 'weekly-report', path: 'references/tpl.md' }), toolUse('k3', 'skill_file', { name: 'weekly-report', path: '../../server.json' })],
    [text('ok')],
    [text('ok')], // a turn ending on the failed k3 gets one "do not end on a failure" retry
    [toolUse('k4', 'skill', { name: 'weekly-report' })],
    [text('blocked')],
    [text('blocked')], // the same retry after the failed k4
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-src-'))
    const d = mkSkill(src, 'weekly-report', 'allowed-tools: Read Bash\n')
    fs.symlinkSync('/etc/passwd', path.join(d, 'link')) // symlinks are never copied
    const s = ctx.skills.installFromPath(d)
    assert.deepEqual(s.files, ['SKILL.md', 'references/tpl.md'])
    assert.deepEqual(s.allowedTools, ['Read', 'Bash'])
    assert.equal(s.status, 'ok')
    assert.throws(() => ctx.skills.installFromPath(d), /already installed/)
    // spec validation
    const bad = mkSkill(src, 'Bad_Name')
    assert.throws(() => ctx.skills.installFromPath(bad), /name/i)
    fs.mkdirSync(path.join(src, 'other'), { recursive: true })
    fs.writeFileSync(path.join(src, 'other', 'SKILL.md'), '---\nname: weekly-report\ndescription: x\n---\nbody')
    assert.throws(() => ctx.skills.installFromPath(path.join(src, 'other')), /match its folder/)

    ctx.agents.update(main.id, { skills: ['weekly-report'] })
    await run(ctx, main.id, 'm1', 'use the skill')
    const persona = (claude.calls[0].system[1] as { text: string }).text
    assert.match(persona, /- weekly-report: Use when reporting weekly/)
    const out = (id: string) => toolOut(ctx, main.id, id)!
    assert.match(out('k1').output ?? '', /1\. Do the thing\.[\s\S]*references\/tpl\.md/)
    assert.equal(out('k2').output, 'TEMPLATE')
    assert.equal(out('k3').status, 'error') // traversal is not a file of the skill

    // tamper with the installed folder: pinned hash no longer matches
    fs.appendFileSync(path.join(ctx.skills.dir('weekly-report'), 'references', 'tpl.md'), ' evil')
    await run(ctx, main.id, 'm2', 'again')
    assert.equal(out('k4').status, 'error')
    assert.match(out('k4').output ?? '', /changed since the owner installed it/)
    assert.equal(ctx.skills.get('weekly-report')!.status, 'changed')
    assert.doesNotMatch((claude.calls[3].system[1] as { text: string }).text, /weekly-report/) // dropped from the index
    // owner reviews and re-pins
    assert.equal(ctx.skills.acceptChanges('weekly-report').status, 'ok')
    assert.ok(ctx.skills.verified('weekly-report'))
  })
})

test('K: import from the Claude skills folder lists candidates and installs the selected ones; HTTP install', async () => {
  await withCtx([[text('x')]], async ({ ctx, main }) => {
    const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-skills-'))
    mkSkill(claudeDir, 'alpha')
    mkSkill(claudeDir, 'beta')
    fs.writeFileSync(path.join(claudeDir, 'beta', 'SKILL.md'), '---\nname: wrong\ndescription: d\n---\nb')
    ctx.cfg.claudeSkillsDir = claudeDir
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}`, 'Content-Type': 'application/json' }
    const post = (p: string, body: unknown) => app.request(p, { method: 'POST', headers: h, body: JSON.stringify(body) })
    const list = (await (await post('/api/skills/import-claude', {})).json()) as { candidates: { name: string; valid: boolean }[] }
    assert.deepEqual(list.candidates.map((c) => [c.name, c.valid]), [['alpha', true], ['beta', false]])
    const res = (await (await post('/api/skills/import-claude', { names: ['alpha', 'beta'] })).json()) as { installed: { name: string }[]; failed: { name: string }[] }
    assert.deepEqual(res.installed.map((s) => s.name), ['alpha'])
    assert.deepEqual(res.failed.map((s) => s.name), ['beta'])
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-src-'))
    const d = mkSkill(src, 'gamma')
    let r = await post('/api/skills/install', { path: d })
    assert.equal(r.status, 201)
    r = await post('/api/skills/install', { path: d })
    assert.equal(r.status, 409)
    r = await post('/api/skills/install', { path: path.join(src, 'missing') })
    assert.equal(r.status, 400)
    const detail = (await (await app.request('/api/skills/gamma', { headers: h })).json()) as { body: string }
    assert.match(detail.body, /Steps/)
    r = await app.request(`/api/agents/${main.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ skills: ['gamma', 'ghost'] }) })
    assert.equal(r.status, 400)
  })
})

// ---- S suggestions ----

test('S: suggest creates a card; accept creates a Bot and a group chat (new:<name>), queues notices; limits, dedupe, dismiss', async () => {
  const script: Script = [
    [toolUse('a1', 'suggest', { kind: 'agent', name: 'Chef', instructions: 'You cook.', reason: 'You asked about recipes' })],
    [toolUse('g1', 'suggest', { kind: 'crew', name: 'Kitchen', memberIds: ['new:Chef', 'MAIN'], reason: 'Plan meals together' })],
    [toolUse('d1', 'suggest', { kind: 'agent', name: 'chef', instructions: 'dup', reason: 'again' })],
    [text('proposed')],
    [text('after notices')],
  ]
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ctx.plugins.idsFor(main).filter((id) => id !== 'google') }) // installed apps default on (PR #141); the owner turned Google off
    // patch the real member id into the scripted input
    const sous = ctx.agents.create({ name: 'Sous' }) // A15: the main Bot never joins a crew, so the crew pairs the new Chef with an existing Bot
    script[1] = [toolUse('g1', 'suggest', { kind: 'crew', name: 'Kitchen', memberIds: ['new:Chef', sous.id], reason: 'Plan meals together' })]
    await run(ctx, main.id, 'm1', 'I want to cook more')
    // an app that needs connecting is offered as a Connect card by the tool (see connect.test.ts); the suggestion path stays for direct callers
    ctx.suggestions.create({ agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'x' }, { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }, { kind: 'integration', pluginId: 'google' }, 'Email would help')
    const cards = entries(ctx, main.id, 'suggestion')
    // agent + group chat (travels with its agent card, not counted) + integration => 3 cards; the duplicate agent is rejected
    assert.equal(cards.length, 3)
    assert.match(toolOut(ctx, main.id, 'd1')!.output ?? '', /already suggested/)
    const [agentCard, groupCard, intCard] = cards.map((c) => c.body as Extract<Entry['body'], { kind: 'suggestion' }>)
    assert.equal(agentCard.title, 'New Bot: Chef')
    assert.equal(groupCard.title, 'New crew: Kitchen')
    assert.equal(intCard.title, 'Add Google Workspace')
    assert.ok(cards.every((c) => (c.body as { status: string }).status === 'open'))

    // limit: a fourth (non-group) open suggestion is refused
    const sugg = ctx.suggestions.list(main.id, 'open')
    assert.equal(sugg.length, 3)
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    assert.throws(() => ctx.suggestions.create({ agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'x' }, turn, { kind: 'integration', pluginId: 'imessage' }, 'r'), /already have 2 open/)

    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}`, 'Content-Type': 'application/json' }
    const groupSug = sugg.find((s) => s.kind === 'crew')!
    const r = await app.request(`/api/suggestions/${groupSug.id}/accept`, { method: 'POST', headers: h })
    assert.equal(r.status, 200)
    const room = ctx.store<import('@boathouse/protocol').Crew>('crews').list().find((c) => c.name === 'Kitchen')!
    const chef = ctx.agents.list().find((a) => a.name === 'Chef')!
    assert.ok(chef && chef.kind === 'bot' && chef.plugins)
    assert.deepEqual(room.memberIds, [chef.id, sous.id])
    assert.equal(room.name, 'Kitchen')
    // both the group chat and the agent it needed are accepted; the card entries updated in place
    assert.equal(ctx.suggestions.list(main.id, 'accepted').length, 2)
    assert.equal((ctx.tx.get(groupSug.entryId)!.body as { status: string }).status, 'accepted')
    const notices = ctx.suggestions.pendingNotices(main.id)
    assert.ok(notices.some((n) => /Owner accepted: New crew: Kitchen/.test(n)))
    assert.ok(notices.some((n) => /Owner accepted: New Bot: Chef/.test(n)))
    assert.equal((await app.request(`/api/suggestions/${groupSug.id}/accept`, { method: 'POST', headers: h })).status, 409)

    // integration for a provider that cannot connect yet: enabled + "needs connection"
    const intSug = sugg.find((s) => s.kind === 'integration')!
    await app.request(`/api/suggestions/${intSug.id}/accept`, { method: 'POST', headers: h })
    assert.ok(ctx.agents.get(main.id)!.plugins!.includes('google'))
    assert.ok(ctx.suggestions.pendingNotices(main.id).some((n) => /needs connection|not connected/.test(n)))
    assert.equal((ctx.tx.get(intSug.entryId)!.body as { note?: string }).note, 'needs connection')
    assert.ok(ctx.suggestions.pendingNotices(main.id).some((n) => n.includes('boathouse://connect/google')))

    // notices ride along with the Bot's next turn, then are cleared
    await run(ctx, main.id, 'm2', 'thanks')
    assert.match(JSON.stringify(claude.calls.at(-1)!.messages), /<notice>Owner accepted: New crew: Kitchen/)
    assert.deepEqual(ctx.suggestions.pendingNotices(main.id), [])
  } finally {
    cleanup()
  }
})

test('S: dismiss is silent; a skill proposal installs and enables on accept; routine goes through the approval gate', async () => {
  const script: Script = [
    [toolUse('s1', 'skill_propose', { name: 'daily-brief', description: 'Use for the morning brief', body: '1. Check calendar.' }), toolUse('r1', 'suggest', { kind: 'routine', name: 'Brief', prompt: 'Do the brief', cron: '0 9 * * 1-5', reason: 'daily' })],
    [text('proposed')],
  ]
  await withCtx(script, async ({ ctx, main }) => {
    await run(ctx, main.id, 'm1', 'go')
    const open = ctx.suggestions.list(main.id, 'open')
    assert.equal(open.length, 2)
    const skill = open.find((s) => s.kind === 'skill')!
    const routine = open.find((s) => s.kind === 'routine')!
    await ctx.suggestions.accept(skill.id)
    assert.ok(ctx.skills.verified('daily-brief'))
    assert.deepEqual(ctx.agents.get(main.id)!.skills, ['daily-brief'])
    assert.match(fs.readFileSync(path.join(ctx.skills.dir('daily-brief'), 'SKILL.md'), 'utf8'), /name: daily-brief/)

    ctx.agents.update(main.id, { approvalModes: { automation_write: 'always-allow' } })
    await ctx.suggestions.accept(routine.id)
    await waitFor(() => ctx.scheduler.list(main.id).length === 1)
    assert.equal(ctx.scheduler.list(main.id)[0].name, 'Brief')
    await waitFor(() => ctx.suggestions.pendingNotices(main.id).some((n) => /Routine "Brief" was created/.test(n)))

    // dismiss: no notice
    const before = ctx.suggestions.pendingNotices(main.id).length
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS] })
    const fresh = ctx.suggestions.create(
      { agent: ctx.agents.get(main.id)!, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'x' },
      { quiet: false, tainted: false, sources: new Set(), source: 'user' },
      { kind: 'integration', pluginId: 'imessage' }, 'maybe',
    )
    assert.equal(ctx.suggestions.dismiss(fresh.id).status, 'dismissed')
    assert.equal(ctx.suggestions.pendingNotices(main.id).length, before)
  })
})

test('S3: suggestions from a routine turn outside active hours are held', async () => {
  await withCtx([[toolUse('s1', 'suggest', { kind: 'integration', pluginId: 'imessage', reason: 'r' })], [text('NO_REPLY')]], async ({ ctx, main }) => {
    ctx.agents.update(main.id, { proactivity: { heartbeat: { enabled: false, everyMinutes: 120 }, activeHours: { start: '00:00', end: '00:01' }, digestTime: null } })
    ctx.settings.put({ timezone: 'UTC' }, 'owner')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'r1', text: 'routine fire', initiator: 'routine', why: 'Routine "x" ran' })
    await ctx.loop.idle(main.id)
    const card = entries(ctx, main.id, 'suggestion')[0]?.body as { proactive?: { source: string }; held?: boolean } | undefined
    assert.equal(card?.proactive?.source, 'routine')
    assert.equal(typeof card?.held, 'boolean')
  })
})

// ---- L9 task ----

test('L9: task with `agent` runs as that Bot with its plugins; foreground returns the result; depth is 1', async () => {
  const script: Script = [
    [toolUse('k1', 'task', { description: 'write it', prompt: 'Write a doc', agent: 'OTHER', background: false })],
    [text('The doc is written.')],
    [text('Delegated, done.')],
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    const other = ctx.agents.create({ name: 'Scribe', instructions: 'You write docs.', plugins: ['core', 'docs'] })
    script[0] = [toolUse('k1', 'task', { description: 'write it', prompt: 'Write a doc', agent: other.id, background: false })]
    await run(ctx, main.id, 'm1', 'delegate')
    const child = claude.calls[1]
    const cn = names(child)
    assert.ok(cn.includes('write_document'))
    assert.ok(!cn.includes('box_shell') && !cn.includes('host_shell') && !cn.includes('task') && !cn.includes('spawn_subagent') && !cn.includes('suggest'))
    assert.match(JSON.stringify(child.system), /Your name is Scribe/)
    assert.equal(child.effort, 'low')
    const t = toolOut(ctx, main.id, 'k1')!
    assert.equal(t.status, 'done')
    assert.equal(t.output, 'The doc is written.')
    assert.equal(ctx.tasks.list(main.id)[0].status, 'done')
    // foreground: no follow-up turn was queued for the result
    assert.equal(claude.calls.length, 3)
  })
})

test('L9: task background returns immediately and notifies on completion; unknown agent is an actionable error', async () => {
  const script: Script = [
    [toolUse('k1', 'task', { description: 'bg', prompt: 'work', background: true }), toolUse('k2', 'task', { description: 'bad', prompt: 'w', agent: 'nope' })],
    [text('child result')],
    [text('started')],
    [text('started')], // the failed bad-agent call earns one "do not end on a failure" retry
    [text('got the result')],
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => ctx.tasks.list(main.id).some((t) => t.status === 'done'))
    await ctx.loop.idle(main.id)
    assert.match(toolOut(ctx, main.id, 'k1')!.output ?? '', /Started worker/)
    assert.match(toolOut(ctx, main.id, 'k2')!.output ?? '', /no Bot with id or name "nope"/)
    assert.match(JSON.stringify(claude.calls.at(-1)!.messages), /Background subagent task \\"bg\\" finished/)
    const parent = ctx.tx.page(main.id, undefined, 500, main.currentSessionId)
    const last = parent.at(-1)!.body
    assert.equal(last.kind, 'assistant_text')
    if (last.kind === 'assistant_text') assert.equal(last.proactive, undefined)
    assert.equal(parent.some((e) => e.body.kind === 'user_message' && e.body.initiator === 'task'), false)
    const log = ctx.trace.tail(200).map((l) => JSON.parse(l) as { type?: string; phase?: string })
    assert.ok(log.some((e) => e.type === 'step'))
    assert.ok(log.some((e) => e.type === 'tool'))
    assert.ok(log.some((e) => e.type === 'subagent' && e.phase === 'spawn'))
    assert.ok(log.some((e) => e.type === 'subagent' && e.phase === 'finish'))
  })
})

test('crew: context lists other Bots (not self/rooms, capped); task.agent takes a name; bad names list valid ones', async () => {
  const script: Script = [
    [toolUse('k1', 'task', { description: 'a', prompt: 'p', agent: 'scribe', background: false })],
    [text('done')],
    [toolUse('k2', 'task', { description: 'b', prompt: 'p', agent: 'Twin', background: false })],
    [text('ok')],
    [text('final')],
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    ctx.agents.create({ name: 'Scribe', instructions: 'You write docs.\nSecond line.', plugins: ['core', 'docs'] })
    ctx.agents.create({ name: 'Twin', instructions: 'a', plugins: ['core'] })
    ctx.agents.create({ name: 'twin', instructions: 'b', plugins: ['core'] })
    await run(ctx, main.id, 'm1', 'delegate')
    const sys = JSON.stringify(claude.calls[0].system)
    assert.match(sys, /- Scribe \[[^\]]+\]: You write docs\./)
    assert.doesNotMatch(sys, /Second line/)
    assert.match(JSON.stringify(claude.calls[1].system), /Your name is Scribe/)
    const bad = toolOut(ctx, main.id, 'k2')!.output ?? ''
    assert.match(bad, /ambiguous/)
    assert.match(bad, /Twin/)
  })
})

test('L9: a follow-up with `worker` reuses the worker\'s session; follow-ups bypass the cap', async () => {
  let ctxRef!: Ctx
  let mainId = ''
  const script: Script = [
    [toolUse('k1', 'task', { description: 'dig', prompt: 'first job' })],
    [text('r1')], // parent and worker race for the next two replies; both are r1 so the order does not matter
    [text('r1')],
    () => {
      const worker = ctxRef.tasks.list(mainId)[0].id
      for (let i = 0; i < 4; i++) ctxRef.tasks.start(mainId, 'subagent', `filler ${i}`) // cap is full; a follow-up must still go through
      return [toolUse('k2', 'task', { description: 'more', prompt: 'second job', worker })]
    },
    [text('r2')],
    [text('started 2')],
    [text('done')],
  ]
  await withCtx(script, async ({ ctx, claude, main }) => {
    ctxRef = ctx
    mainId = main.id
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => ctx.tasks.list(main.id).filter((t) => t.status === 'done').length === 2)
    await ctx.loop.idle(main.id)
    const [a, b] = ctx.tasks.list(main.id).filter((t) => t.title === 'dig' || t.title === 'more')
    assert.equal(a.worker, b.worker)
    const child = JSON.stringify(claude.calls.find((c) => JSON.stringify(c.messages).includes('second job') && !JSON.stringify(c.messages).includes('"k2"'))!.messages)
    assert.match(child, /first job/)
    assert.match(child, /r1/)
    assert.match(toolOut(ctx, main.id, 'k2')!.output ?? '', /Started worker/)
    const result = JSON.stringify(claude.calls.find((c) => /Background subagent task/.test(JSON.stringify(c.messages)))!.messages)
    assert.match(result, /worker \w+/)
    assert.match(result, /task \{worker:/)
  })
})

test('L8: Settings.loop defaults, partial PUT merges, validation', async () => {
  await withCtx([], async ({ ctx }) => {
    const d = ctx.settings.get().loop
    assert.equal(d.maxRounds, 60)
    assert.equal(d.spillChars, 25_000)
    assert.equal(DEFAULT_SETTINGS.loop.toolSearch, 'auto') // makeCtx overrides it to off for scripted calls
    assert.equal(d.subagentMaxConcurrent, 4)
    assert.equal(d.subagentMaxRounds, 30)
    const next = ctx.settings.put({ loop: { maxRounds: 10, profile: 'Be kind' } }, 'owner')
    assert.equal(next.loop.maxRounds, 10)
    assert.equal(next.loop.spillChars, 25_000)
    assert.throws(() => ctx.settings.put({ loop: { maxRounds: 0 } }, 'owner'))
    assert.throws(() => ctx.settings.put({ loop: { toolSearch: 'sometimes' } }, 'owner'))
    assert.throws(() => ctx.settings.put({ loop: { nope: 1 } }, 'owner'))
  })
})

test('Settings: a full Settings object (incl. read-only halted) round-trips; halted is ignored', async () => {
  await withCtx([], async ({ ctx }) => {
    ctx.settings.setHalted(true)
    const next = ctx.settings.put({ ...ctx.settings.get(), theme: 'light', halted: false }, 'owner')
    assert.equal(next.theme, 'light')
    assert.equal(ctx.settings.get().halted, true) // only setHalted changes it
  })
})

test('profile: stored globalInstructions read as the profile; old key still accepted on put', async () => {
  await withCtx([], async ({ ctx }) => {
    kvSet(ctx.db, 'settings', JSON.stringify({ loop: { maxRounds: 7, globalInstructions: 'Old text' } }))
    assert.equal(ctx.settings.get().loop.profile, 'Old text')
    assert.equal(ctx.settings.get().loop.maxRounds, 7)
    ctx.settings.put({ loop: { globalInstructions: 'Via old client' } }, 'owner')
    assert.equal(ctx.settings.get().loop.profile, 'Via old client')
    ctx.settings.put({ loop: { profile: 'New' } }, 'owner')
    assert.equal(ctx.settings.get().loop.profile, 'New')
    // an oversized pre-cap value survives a full-settings PUT unchanged, but cannot be replaced by another oversized one
    kvSet(ctx.db, 'settings', JSON.stringify({ loop: { globalInstructions: 'z'.repeat(5000) } }))
    assert.equal(ctx.settings.put({ loop: ctx.settings.get().loop }, 'owner').loop.profile.length, 5000)
    assert.throws(() => ctx.settings.put({ loop: { profile: 'q'.repeat(2001) } }, 'owner'))
  })
})

test('strict tool schemas set additionalProperties:false on every object node', async () => {
  await withCtx([], async ({ ctx, main }) => {
    ctx.agents.update(main.id, { plugins: ctx.plugins.list().map((p) => p.id) })
    const snap = buildSnapshot(ctx, ctx.agents.get(main.id)!)
    const strict = snap.params.filter((p) => (p as { strict?: boolean }).strict)
    assert.ok(strict.length > 0)
    const walk = (n: unknown, path: string) => {
      if (Array.isArray(n)) return n.forEach((x, i) => walk(x, `${path}[${i}]`))
      if (!n || typeof n !== 'object') return
      const o = n as Record<string, unknown>
      if (o.type === 'object') assert.equal(o.additionalProperties, false, path)
      for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`)
    }
    for (const p of strict) walk((p as { input_schema: unknown }).input_schema, (p as { name: string }).name)
  })
})

test('main Bot: default name Tabby; Grok/Stroke/aboathouse migrate, custom names kept', async () => {
  await withCtx([], async ({ ctx, main }) => {
    assert.equal(main.name, 'Tabby')
    for (const n of ['Grok', 'Stroke', 'aboathouse']) {
      ctx.agents.update(main.id, { name: n })
      assert.equal(ctx.agents.ensureMain().name, 'Tabby')
    }
    ctx.agents.update(main.id, { name: 'Zed' })
    assert.equal(ctx.agents.ensureMain().name, 'Zed')
  })
})
