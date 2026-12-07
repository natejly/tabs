// OpenAI prompt caching only reuses an exact prefix, so any drift in instructions, tools or earlier input silently multiplies cost.
// Known exceptions, not exercised here: a round after tool_search/load_tools adds a tool (snapshot.ts), and a third tool image
// rewrites an older image stub (pruneImages in transcript.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOpenAI } from './providers/openai.js'
import { makeCtx } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'
import type { ToolDef } from './tools/types.js'

type Body = { instructions: string; tools?: unknown[]; input: unknown[]; prompt_cache_key: string }
type Call = { name: string; args: unknown }

const peek: ToolDef = { name: 'peek', description: 'read only', properties: {}, required: [], readOnly: true, summary: () => 'peek', async run() { return 'peeked' } }
const plug: PluginManifest = { id: 'prefixp', name: 'Prefix', icon: 'x', version: '1', description: 'd', tools: [peek], hot: ['peek'], outbound: [], defaultEnabled: true }

const sse = (items: unknown[]): Response => {
  const ev = items.map((item) => `data: ${JSON.stringify({ type: 'response.output_item.done', item })}\n\n`).join('')
  const done = `data: ${JSON.stringify({ type: 'response.completed', response: { output: [], usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`
  return new Response(ev + done + 'data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

test('consecutive OpenAI requests share instructions, tools, cache key and an exact input prefix', async () => {
  const bodies: Body[] = []
  const rounds: Call[][] = []
  let id = 0
  const fakeFetch = (async (url: string, init: { body: string }) => {
    if (!String(url).endsWith('/responses')) return new Response('{}')
    const body = JSON.parse(init.body) as Body & { text?: unknown }
    if (body.text) return sse([{ type: 'message', content: [{ type: 'output_text', text: '{"verdict":"allow","reason":"ok"}' }] }]) // side reviewers (memory) use json_schema; not the main thread
    bodies.push(body)
    const calls = rounds.shift() ?? [] // empty = final text
    return sse(calls.length
      ? calls.map((c) => ({ type: 'function_call', call_id: `call_${id++}`, name: c.name, arguments: JSON.stringify(c.args) }))
      : [{ type: 'message', content: [{ type: 'output_text', text: 'done' }] }])
  }) as unknown as typeof fetch

  const { ctx, cleanup } = makeCtx(createOpenAI({ key: () => 'sk-test', fetch: fakeFetch }), undefined, [plug])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { model: 'openai:gpt-5.5', plugins: [...(main.plugins ?? []), 'prefixp'] })
    const todo = (s: string): Call => ({ name: 'todo_write', args: { todos: [{ id: 's1', content: s, status: 'in_progress' }] } })
    const plan: Call = { name: 'ambition_plan', args: { altitude: 'a', depth: 'd', range: 'r', verify: 'v' } }
    const note = (text: string): Call => ({ name: 'memory_note', args: { text } })
    const peeked: Call = { name: 'peek', args: {} }
    const turns: [string, Call[][]][] = [
      ['hello there', [[todo('one')], [plan], [note('Owner likes tea')], [peeked]]],
      ['and another thing', [[peeked], [note('Owner has a cat')], [todo('two')], [peeked]]],
      ['one more', [[plan], [todo('three')], [peeked]]],
    ]
    const starts = new Set<number>() // first request of each turn: the only place a memory write may change the instructions
    for (const [i, [text, rs]] of turns.entries()) {
      starts.add(bodies.length)
      rounds.push(...rs, [])
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: `t${i}`, text })
      await ctx.loop.idle(main.id)
    }

    assert.ok(bodies.length >= 15, `expected every scripted round to reach the wire, got ${bodies.length}`)
    for (let n = 1; n < bodies.length; n++) {
      const [a, b] = [bodies[n - 1]!, bodies[n]!]
      // Within a turn the instructions never move. At a turn start they move only because the last turn wrote memory (a frozen wake was bug M1).
      if (!starts.has(n)) assert.equal(b.instructions, a.instructions, `instructions drifted at request ${n}`)
      assert.equal(JSON.stringify(b.tools), JSON.stringify(a.tools), `tools drifted at request ${n}`)
      assert.equal(b.prompt_cache_key, a.prompt_cache_key, `prompt_cache_key drifted at request ${n}`)
      assert.deepEqual(b.input.slice(0, a.input.length), a.input, `input of request ${n - 1} is not a prefix of request ${n}`)
    }
    const changed = [...starts].filter((n) => n > 0 && bodies[n]!.instructions !== bodies[n - 1]!.instructions)
    assert.ok(changed.length <= 2, 'only the two turns after a memory_note rebuild the wake')
    assert.match(bodies.at(-1)!.instructions, /Owner has a cat/, 'the last turn sees the note of the turn before')
  } finally { cleanup() }
})
