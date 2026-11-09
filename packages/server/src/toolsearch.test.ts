import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, TurnRequest } from './claude.js'
import type { Ctx } from './ctx.js'
import { addMac, FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { intentNames, loadedTools, rank, searchDef } from './toolsearch.js'

type Script = Array<Block[] | ((req: TurnRequest) => Block[])>
async function withCtx(script: Script, fn: (x: { ctx: Ctx; claude: FakeClaude; id: string }) => Promise<void>): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  try { await fn({ ctx, claude, id: ctx.agents.ensureMain().id }) } finally { cleanup() }
}
const run = async (ctx: Ctx, id: string, mid: string, msg: string) => {
  await ctx.loop.sendPrompt({ agentId: id, messageId: mid, text: msg })
  await ctx.loop.idle(id)
}
const names = (req: TurnRequest) => req.tools.map((t) => (t as { name: string }).name)

test('rank: BM25 prefers name hits, drops non-matches', () => {
  const docs = [
    { name: 'host_shell', description: "Run a shell command on the owner's Mac" },
    { name: 'calendar_list', description: 'List upcoming calendar events' },
    { name: 'mail_send', description: 'Send an email' },
  ]
  assert.deepEqual(rank(docs, 'calendar events').map((d) => d.name), ['calendar_list'])
  assert.deepEqual(rank(docs, 'shell')[0]!.name, 'host_shell')
  assert.deepEqual(rank(docs, 'zebra'), [])
  assert.equal(rank(docs, 'e', 1).length, 0) // too short to prefix-match
})

test('local search: hot tools + tool_search, matches load for the next call and stay loaded', async () => {
  await withCtx([[toolUse('s1', 'tool_search', { query: 'read_file on the owner Mac' })], [text('done')], [text('again')]], async ({ ctx, claude, id }) => {
    ctx.settings.put({ model: 'openai:gpt-5' })
    await run(ctx, id, 'm1', 'run ls on my mac')
    const first = names(claude.calls[0]!)
    assert.ok(first.includes('tool_search') && first.includes('box_shell'))
    assert.ok(!first.includes('host_read_file'))
    assert.ok(claude.calls[0]!.tools.every((t) => !('defer_loading' in t) && !String((t as { type?: string }).type ?? '').startsWith('tool_search_tool')))
    const second = names(claude.calls[1]!)
    assert.deepEqual(second.slice(0, first.length), first) // cache-friendly: same prefix
    assert.ok(second.indexOf('host_read_file') >= first.length) // loaded tools come after the hot ones
    assert.ok(loadedTools(ctx, ctx.agents.get(id)!.currentSessionId).includes('host_read_file'))
    await run(ctx, id, 'm2', 'and again')
    assert.deepEqual(names(claude.calls[2]!), second) // sticky across turns
  })
})

test('local search: modes. off sends everything, local forces search, native does nothing for openai', async () => {
  await withCtx([[text('a')], [text('b')], [text('c')]], async ({ ctx, claude, id }) => {
    ctx.settings.put({ model: 'fireworks:accounts/x/models/y', loop: { toolSearch: 'off' } })
    await run(ctx, id, 'm1', 'x')
    assert.ok(names(claude.calls[0]!).includes('host_shell') && !names(claude.calls[0]!).includes('tool_search'))
    ctx.settings.put({ loop: { toolSearch: 'native' } })
    await run(ctx, id, 'm2', 'x')
    assert.ok(names(claude.calls[1]!).includes('host_shell'))
    ctx.agents.update(id, { plugins: ['core'] }) // few tools: auto would not search
    ctx.settings.put({ loop: { toolSearch: 'local' } })
    await run(ctx, id, 'm3', 'x')
    const n = names(claude.calls[2]!)
    assert.ok(n.includes('tool_search'))
  })
})

test('local search: a per-Bot override wins; unloaded tools are refused with a hint; blocked tools are never found', async () => {
  await withCtx([[toolUse('u1', 'host_list_directory', { path: '/' })], [toolUse('s1', 'tool_search', { query: 'shell command' })], [text('ok')]], async ({ ctx, claude, id }) => {
    ctx.settings.put({ model: 'openai:gpt-5', loop: { toolSearch: 'off' }, toolPolicy: { host_shell: 'block' } })
    ctx.agents.update(id, { context: { toolSearch: 'auto' } })
    await run(ctx, id, 'm1', 'x')
    assert.ok(names(claude.calls[0]!).includes('tool_search'))
    const out = (tid: string) => { const b = ctx.tx.toolCall(tid)?.body; return b?.kind === 'tool_call' ? b : undefined }
    assert.match(out('u1')!.output ?? '', /not loaded yet.*tool_search/)
    assert.ok(!names(claude.calls[2]!).includes('host_shell')) // blocked: filtered before it can be found
  })
})

test('intentNames: a namespace word selects that plugin tools', () => {
  const docs = [
    { name: 'host_shell', plugin: 'mac', pluginName: 'Your computer' },
    { name: 'host_read_file', plugin: 'mac', pluginName: 'Your computer' },
    { name: 'box_shell', plugin: 'computer', pluginName: "Bot's computer" },
  ]
  assert.deepEqual(intentNames(docs, 'run this on my mac').sort(), ['host_read_file', 'host_shell'])
  assert.deepEqual(intentNames(docs, 'hello'), [])
  assert.deepEqual(intentNames(docs, 'machine'), [])
})

test('intentNames: descriptions preload tools, capped, common words and stopwords do not', () => {
  const d = (name: string, description: string) => ({ name, plugin: name, pluginName: name, description })
  const docs = [
    d('mail_find', 'Search messages, including invoices and receipts'),
    d('cal_list', 'List upcoming events'),
    ...Array.from({ length: 8 }, (_, i) => d(`t${i}`, 'Works with files on disk')),
  ]
  assert.deepEqual(intentNames(docs, 'show the invoice and receipt from last week'), ['mail_find'])
  // One shared word is noise: a hint changes the tools block ahead of system and messages, so it must be a strong match to be worth a cache rewrite.
  assert.deepEqual(intentNames(docs, 'show the invoice from last week'), [])
  assert.deepEqual(intentNames(docs, 'hello'), [])
  assert.deepEqual(intentNames(docs, 'please check this with your files'), []) // stopwords, and "files" is in 8 descriptions
  const many = Array.from({ length: 10 }, (_, i) => d(`u${i}`, i < 6 ? 'rare widget' : 'other'))
  assert.equal(intentNames([...many, d('v', 'rare widget'), d('w', 'rare widget')], 'rare widget').length, 0) // 8 > cap: too common
  assert.equal(intentNames(many, 'rare widget').length, 6)
})

test('anthropic auto sends hot tools plus load_tools, not every schema', async () => {
  await withCtx([[text('a')]], async ({ ctx, claude, id }) => {
    await run(ctx, id, 'm1', 'x')
    const n = claude.calls[0]!.tools as { type?: string; name: string }[]
    assert.ok(n.some((t) => t.name === 'load_tools'))
    assert.ok(n.some((t) => t.name === 'box_shell'))
    assert.ok(!n.some((t) => t.name === 'host_read_file' || t.name === 'tool_search' || t.type === 'tool_search_tool_bm25_20251119'))
  })
})

test('local search: a loaded tool still goes through approvals', async () => {
  await withCtx([[toolUse('s1', 'tool_search', { query: 'shell command' })], [toolUse('h1', 'host_shell', { command: 'ls' })]], async ({ ctx, id }) => {
    ctx.settings.put({ model: 'openai:gpt-5' })
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'x' })
    const end = Date.now() + 3000
    while (ctx.tx.toolCall('h1')?.body.kind !== 'tool_call' && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
    const b = ctx.tx.toolCall('h1')!.body
    assert.equal(b.kind === 'tool_call' && b.status, 'pending_approval')
    ctx.loop.interrupt(id); await ctx.loop.idle(id)
  })
})

test('local search: a routine run keeps its extra tools after tool_search refreshes the snapshot', async () => {
  await withCtx([[toolUse('s1', 'tool_search', { query: 'shell on the owner Mac' })], [text('done')]], async ({ ctx, claude, id }) => {
    ctx.settings.put({ model: 'openai:gpt-5' })
    const extra = { name: 'routine_only', description: 'x', properties: {}, required: [], summary: () => 's', run: async () => 'ok' }
    await ctx.loop.runIsolated({ agent: ctx.agents.get(id)!, text: 'go', wrapAs: 'r', why: 'w', routine: { id: 'r1', runId: 'u1' }, tools: [extra] })
    assert.ok(names(claude.calls[0]!).includes('routine_only'))
    assert.ok(names(claude.calls[1]!).includes('routine_only'))
  })
})

test('tool_search: exact names load only themselves, report available ones, never fuzzy-search', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const lazy = [{ name: 'file_create', description: 'Create a file with this code' }, { name: 'mail_send', description: 'Send mail' }, { name: 'cal_list', description: 'List events' }]
  const s = searchDef(lazy, ['claude_code_resume'])
  const go = async (query: string) => String(await s.run({ query }, { ctx, t: { mSessionId: 's' } } as never))
  assert.match(await go('+mail_send'), /^Loaded 1 tool; call them now:\n- mail_send: Send mail$/)
  assert.deepEqual(loadedTools(ctx, 's'), ['mail_send'])
  assert.equal(await go('+claude_code_resume'), 'claude_code_resume is already available; call it directly.')
  assert.match(await go('routine_x'), /^No tool named routine_x is available here\. Do not search for it again\. If you are a worker, finish/)
  const both = await go('+cal_list +claude_code_resume gone_one')
  assert.match(both, /Loaded 1 tool[^]*- cal_list[^]*claude_code_resume is already available[^]*No tool named gone_one/)
  assert.deepEqual(loadedTools(ctx, 's'), ['mail_send', 'cal_list'])
  assert.match(await go('+a_b +c_d'), /No tool named a_b[^]*No tool named c_d/)
  assert.deepEqual(loadedTools(ctx, 's'), ['mail_send', 'cal_list']) // nothing unrelated loaded
  // mixed: BM25 over the whole query, exact hit first
  assert.match(await go('mail_send code'), /Loaded 2 tools[^]*\n- mail_send[^]*\n- file_create/)
  // plain words unchanged
  assert.match(await go('zzzqqq'), /^No tools matched/)
  assert.match(await go('events'), /- cal_list/)
  cleanup()
})
