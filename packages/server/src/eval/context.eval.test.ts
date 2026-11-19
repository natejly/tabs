import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mem } from '../plugins/optmem/optmem.js'
import { contextLine, PRODUCT_PROMPT, stampHistoryCache } from '../prompt.js'
import { clipSchema, buildSnapshot, buildSystem, cachePrefix } from '../snapshot.js'
import { FakeClaude, makeCtx } from '../testutil.js'

test('history cache breakpoint stays on the message before the latest user turn', () => {
  const clock = contextLine('America/New_York', new Date('2026-10-23T22:00:00Z'))
  const first = stampHistoryCache([{ role: 'user', content: [{ type: 'text', text: clock }] }])
  assert.equal(JSON.stringify(first).includes('cache_control'), false)
  const second = stampHistoryCache([
    { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    { role: 'user', content: [{ type: 'text', text: clock }, { type: 'text', text: 'again' }] },
  ])
  const marked = second[1]!.content as { cache_control?: unknown }[]
  assert.ok(marked.at(-1)?.cache_control)
  assert.equal(JSON.stringify(second[2]).includes('cache_control'), false)
  assert.equal(JSON.stringify(second[2]).includes(clock), true)
  const again = stampHistoryCache(second.map(({ role, content }) => ({ role, content: JSON.parse(JSON.stringify(content)) })))
  assert.equal(JSON.stringify(again[1]), JSON.stringify(second[1]))
})

test('cached prefix is byte-stable when memory changes', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const a = buildSnapshot(ctx, agent, { provider: 'anthropic' })
    const sysA = await buildSystem(ctx, agent, a)
    mem(ctx).append(agent.id, 'Owner is a vegetarian')
    const b = buildSnapshot(ctx, agent, { provider: 'anthropic' })
    const sysB = await buildSystem(ctx, agent, b)
    assert.equal(cachePrefix(sysA, a.params), cachePrefix(sysB, b.params))
    assert.match(JSON.stringify(sysB), /vegetarian/)
    assert.doesNotMatch(cachePrefix(sysA, a.params), /vegetarian|\[\w{3} \w{3} \d+ \d{4}/)
    const br = sysA.findIndex((x) => x.cache_control)
    assert.ok(br >= 0)
    assert.ok(sysA.slice(br + 1).every((x) => !x.cache_control))
  } finally { cleanup() }
})

test('tool schemas keep required fields and clip long property descriptions', () => {
  const long = 'A'.repeat(80) + '. ' + 'B'.repeat(200)
  const out = clipSchema({ type: 'object', properties: { q: { type: 'string', description: long } }, required: ['q'], additionalProperties: false }, false) as {
    required: string[]
    additionalProperties?: boolean
    properties: { q: { description: string } }
  }
  assert.deepEqual(out.required, ['q'])
  assert.equal(out.additionalProperties, undefined)
  assert.ok(out.properties.q.description.length < long.length)
  assert.match(out.properties.q.description, /^A+\.$/)
  const kept = clipSchema({ type: 'object', additionalProperties: false, properties: {} }, true) as { additionalProperties?: boolean }
  assert.equal(kept.additionalProperties, false)
})

test('product prompt keeps the feel rules and does not embed the clock', () => {
  for (const s of ['Never go silent', 'one ask_owner', 'Confirmed memory', 'create the routine and say so', 'Correction memory', 'cursor_run']) {
    assert.match(PRODUCT_PROMPT, new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  assert.doesNotMatch(PRODUCT_PROMPT, /\[\w{3} \w{3} \d+ \d{4} \d+:\d{2}/)
})
