import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { capsInfo, capsOf, resetLearnedForTest } from './caps.js'
import { createFireworks } from './fireworks.js'
import { createOpenAI } from './openai.js'
import { setModelConfig } from './registry.js'
import { firstJson, reviewJson } from './wire.js'

afterEach(() => { setModelConfig(undefined, undefined); resetLearnedForTest() })

const schema = { type: 'object', properties: { ok: { type: 'boolean' } } }
const chatOk = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }))
const refuse = (msg: string) => new Response(JSON.stringify({ error: { message: msg } }), { status: 400 })
/** A fake host: `handle` sees every parsed request body, in order. */
const host = (handle: (body: any, n: number) => Response) => {
  const bodies: any[] = []
  const f = (async (_u: string, init: any) => { const b = JSON.parse(init.body); bodies.push(b); return handle(b, bodies.length) }) as unknown as typeof fetch
  return { f, bodies }
}
const ask = (f: typeof fetch, model: string) => createFireworks({ key: () => 'k', fetch: f, base: () => 'http://x/v1' }).review({ model, system: 's', user: 'u', schema })

test('MA-5-4: a host that rejects response_format gets one text retry, and the model is learned as text-only for this process', async () => {
  const model = 'local:ma5-picky'
  setModelConfig(undefined, { [model]: { structuredOutput: true } }) // owner says structured, so the first request is structured
  const h = host((b, n) => (n === 1 ? refuse("Unknown parameter: 'response_format'") : chatOk('Sure: {"ok":true}')))
  assert.deepEqual(await ask(h.f, model), { ok: true })
  assert.equal(h.bodies.length, 2)
  assert.ok(h.bodies[0].response_format)
  assert.equal(h.bodies[1].response_format, undefined)
  assert.match(h.bodies[1].messages[1].content, /^u\n\nAnswer with one JSON object that matches this JSON schema, and nothing else:/)
  assert.match(h.bodies[1].messages[1].content, /"ok":\{"type":"boolean"\}/)
})

test('MA-5-4: a learned refusal flips structuredOutput for the model, is reported as learned, and reaches no setting', async () => {
  const model = 'local:ma5-learn'
  // a built-in default of false for local would skip the first try: ask the structured path through a model whose caps say true
  setModelConfig(undefined, { [model]: { structuredOutput: true } })
  const h = host((b, n) => (n === 1 ? refuse('response_format is not supported') : chatOk('{"ok":false}')))
  await ask(h.f, model)
  // the override still wins over what was learned (the owner's word beats a guess)
  assert.equal(capsOf(model).structuredOutput, true)
  setModelConfig(undefined, undefined)
  assert.equal(capsOf(model).structuredOutput, false)
  assert.equal(capsInfo(model).from.structuredOutput, 'learned')
})

test('MA-5-4: no override and a Chat Completions model: text mode from the first request, one request, no response_format', async () => {
  const h = host(() => chatOk('```json\n{"ok":true}\n```'))
  assert.deepEqual(await ask(h.f, 'local:ma5-plain'), { ok: true })
  assert.equal(h.bodies.length, 1)
  assert.equal(h.bodies[0].response_format, undefined)
})

test('MA-5-4: a model whose caps say structured sends the schema once and parses the reply', async () => {
  const model = 'local:ma5-structured'
  setModelConfig(undefined, { [model]: { structuredOutput: true } })
  const h = host(() => chatOk('{"ok":true}'))
  assert.deepEqual(await ask(h.f, model), { ok: true })
  assert.equal(h.bodies.length, 1)
  assert.equal(h.bodies[0].response_format.type, 'json_schema')
})

test('MA-5-4: a second 400 after the text retry is an error, not a loop; an unrelated 400 is not retried', async () => {
  const model = 'local:ma5-twice'
  setModelConfig(undefined, { [model]: { structuredOutput: true } })
  const twice = host(() => refuse('bad response_format'))
  await assert.rejects(ask(twice.f, model), /response_format/)
  assert.equal(twice.bodies.length, 2)
  resetLearnedForTest()
  const other = host(() => refuse('context length exceeded'))
  await assert.rejects(ask(other.f, model), /context length/)
  assert.equal(other.bodies.length, 1)
})

test('MA-5-4: a text reply with no JSON object is a provider error', async () => {
  const h = host(() => chatOk('I cannot help with that'))
  await assert.rejects(ask(h.f, 'local:ma5-nojson'), /did not answer with JSON/)
})

const ev = (type: string, o: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`
const respOk = (text: string) => new Response(ev('response.output_item.done', { item: { type: 'message', content: [{ type: 'output_text', text }] } }) + ev('response.completed', { response: { output: [], usage: { input_tokens: 1, output_tokens: 1 } } }))
const askOpenAi = (f: typeof fetch, model = 'openai:gpt-5-mini') => createOpenAI({ key: () => 'k', fetch: f }).review({ model, system: 's', user: 'u', schema })

test('MA-5-5: OpenAI sends the strict schema by default; one request', async () => {
  const h = host(() => respOk('{"ok":true}'))
  assert.deepEqual(await askOpenAi(h.f), { ok: true })
  assert.equal(h.bodies.length, 1)
  assert.equal(h.bodies[0].text.format.strict, true)
})

test('MA-5-5: an owner override of structuredOutput false sends text JSON from the start', async () => {
  setModelConfig(undefined, { 'openai:gpt-5-mini': { structuredOutput: false } })
  const h = host(() => respOk('here: {"ok":true}'))
  assert.deepEqual(await askOpenAi(h.f), { ok: true })
  assert.equal(h.bodies.length, 1)
  assert.equal(h.bodies[0].text, undefined)
  assert.match(h.bodies[0].input[0].content[0].text, /matches this JSON schema/)
})

test('MA-5-5: OpenAI answering 400 about the schema is retried once as text, and learned', async () => {
  const h = host((b, n) => (n === 1 ? refuse('Invalid schema for response_format') : respOk('{"ok":true}')))
  assert.deepEqual(await askOpenAi(h.f, 'openai:gpt-5-nano'), { ok: true })
  assert.equal(h.bodies.length, 2)
  assert.equal(h.bodies[1].text, undefined)
  assert.equal(capsInfo('openai:gpt-5-nano').from.structuredOutput, 'learned')
})

test('MA-5-6: reviewJson and firstJson live on the wire: one object wins, a quoted example loses, a fence is stripped, an array is no answer', () => {
  assert.deepEqual(reviewJson('```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(reviewJson('example {"a":1} answer {"b":2}'), { b: 2 })
  assert.equal(reviewJson('[1,2]'), undefined)
  assert.equal(reviewJson('none'), undefined)
  assert.deepEqual(firstJson('x {"a":1} y {"b":2}'), { a: 1 })
})

test('MA-5-6: the CLI chat client still exports reviewJson and firstJson (re-export)', async () => {
  const c = await import('../plugins/cli-chat/client.js')
  assert.equal(c.reviewJson, reviewJson)
  assert.equal(c.firstJson, firstJson)
})
