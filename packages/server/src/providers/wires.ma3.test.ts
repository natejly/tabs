import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { Msg, TurnRequest } from '../claude.js'
import { toChatRequest } from './fireworks.js'
import { toResponsesRequest } from './openai.js'
import { setModelConfig } from './registry.js'
import { IMAGE_NOTE } from './wire.js'

afterEach(() => setModelConfig(undefined, undefined))

const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }
const messages = [
  { role: 'user', content: [{ type: 'text', text: 'look' }, png] },
  { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'computer', input: {} }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: 'shot' }, png] }] },
] as unknown as Msg[]
const req = (model: string): TurnRequest => ({ model, system: [{ type: 'text', text: 'S' }], messages, tools: [], effort: 'low' })
const text = (x: unknown) => JSON.stringify(x)
const count = (s: string, sub: string) => s.split(sub).length - 1

test('MA-3 6: an owner "cannot read images" swaps every image for the note on the OpenAI wire', () => {
  assert.equal(count(text(toResponsesRequest(req('openai:gpt-5'), 'gpt-5')), 'input_image'), 2) // built-in: both reach the model
  setModelConfig(undefined, { 'openai:gpt-5': { vision: false } })
  const s = text(toResponsesRequest(req('openai:gpt-5'), 'gpt-5'))
  assert.equal(count(s, 'input_image'), 0)
  assert.ok(s.includes(IMAGE_NOTE.slice(0, 30)))
})

test('MA-3 6: the same owner override on the Chat Completions wire', () => {
  setModelConfig(undefined, { 'local:llava:13b': { vision: false } })
  const s = text(toChatRequest(req('local:llava:13b'), 'local:llava:13b'))
  assert.equal(count(s, 'data:image/png'), 0)
  assert.ok(s.includes(IMAGE_NOTE.slice(0, 30)))
  setModelConfig(undefined, undefined)
  assert.equal(count(text(toChatRequest(req('local:llava:13b'), 'local:llava:13b')), 'data:image/png'), 2) // a vision model keeps both
})

test('MA-3 7: imageResults false drops tool-result images on both wires and keeps the user image', () => {
  setModelConfig(undefined, { 'openai:gpt-5': { imageResults: false }, 'local:llava:13b': { imageResults: false } })
  const o = text(toResponsesRequest(req('openai:gpt-5'), 'gpt-5'))
  assert.equal(count(o, 'input_image'), 1) // the user-sent one
  assert.ok(o.includes(IMAGE_NOTE.slice(0, 30)))
  const c = text(toChatRequest(req('local:llava:13b'), 'local:llava:13b', true, false))
  assert.equal(count(c, 'data:image/png'), 1)
  assert.ok(c.includes(IMAGE_NOTE.slice(0, 30)))
})
