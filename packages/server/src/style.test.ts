import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PRODUCT_PROMPT } from './prompt.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const run = async (script: ConstructorParameters<typeof FakeClaude>[0]) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude(script))
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    return ctx.tx.page(main.id).map((e) => e.body)
  } finally {
    cleanup()
  }
}

test('style: a textless first tool round does not get a stock acknowledgement', async () => {
  const a = await run([[toolUse('t1', 'memory_note', { text: 'x' })], [text('Done.')]])
  assert.deepEqual(a.map((b) => b.kind), ['user_message', 'tool_call', 'event_line', 'assistant_text'])
  assert.equal(a.some((b) => b.kind === 'assistant_text' && b.text === 'On it, checking now.'), false)
  const b = await run([[text('On it.'), toolUse('t1', 'memory_note', { text: 'x' })], [text('Done.')]])
  assert.deepEqual(b.map((x) => x.kind), ['user_message', 'assistant_text', 'tool_call', 'event_line', 'assistant_text'])
  assert.equal(b[1].kind === 'assistant_text' && b[1].text, 'On it.')
})

test('style: a server-side tool round (web_fetch) does not get a stock acknowledgement', async () => {
  const fetch = [
    { type: 'server_tool_use', id: 'w1', name: 'web_fetch', input: { url: 'https://example.com' } },
    { type: 'web_fetch_tool_result', tool_use_id: 'w1', content: { type: 'web_fetch_result', url: 'https://example.com', content: {} } },
  ] as unknown as ReturnType<typeof text>[]
  const a = await run([[...fetch], [text('Done.')]])
  assert.equal(a.some((b) => b.kind === 'assistant_text' && b.text === 'On it, checking now.'), false)
})

test('style: the product prompt carries the assistant guidelines', () => {
  assert.match(PRODUCT_PROMPT, /friend\ who\ knows\ the\ work/)
  assert.match(PRODUCT_PROMPT, /Lead\ with\ the\ answer/)
  assert.match(PRODUCT_PROMPT, /Match\ the\ owner's\ length/)
  assert.match(PRODUCT_PROMPT, /Never\ invent\ numbers/)
  assert.match(PRODUCT_PROMPT, /Explain\ a\ technical\ term/)
  assert.match(PRODUCT_PROMPT, /Never\ send\ as\ the\ owner\ on\ your\ own/)
  assert.match(PRODUCT_PROMPT, /permanent\ deletion/)
  assert.match(PRODUCT_PROMPT, /Never\ put\ passwords,\ keys\ or\ tokens\ in\ chat/)
  assert.match(PRODUCT_PROMPT, /owner's\ time\ zone/)
  assert.match(PRODUCT_PROMPT, /create\ the\ routine\ and\ say\ so/)
  assert.match(PRODUCT_PROMPT, /Remember\ preferences/)
  assert.match(PRODUCT_PROMPT, /\[name\]\(url\)/)
  assert.match(PRODUCT_PROMPT, /a\ single\ emoji\ is\ fine/)
  assert.match(PRODUCT_PROMPT, /skip the acknowledgement/)
  assert.match(PRODUCT_PROMPT, /"Working on it"/)
  assert.doesNotMatch(PRODUCT_PROMPT, /names the actual first step/)
  assert.doesNotMatch(PRODUCT_PROMPT, /saying you're on it/)
  assert.match(PRODUCT_PROMPT, /Do not claim a job is progressing/)
})

test('prompt: a tool error is not a denial', () => {
  assert.match(PRODUCT_PROMPT, /error, not a denial/)
})
