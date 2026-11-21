import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VOICE_PROSE_INSTRUCTION } from '@boathouse/protocol'
import { routeVoiceModel, spokenPreface } from './plugins/voice/route.js'
import { FIREWORKS_LOW } from './providers/models.js'

const S = 'anthropic:claude-sonnet-5-5', H = 'anthropic:claude-haiku-5-5'
const auto = (text: string, botModel = S) => routeVoiceModel({ mode: 'auto', text, botModel, low: H })

test('prose instruction is on spoken turns and absent on typed chat', () => {
  assert.equal(spokenPreface(true, 'hey how are you'), VOICE_PROSE_INSTRUCTION)
  assert.equal(spokenPreface(false, 'please read that out loud'), VOICE_PROSE_INSTRUCTION)
  assert.equal(spokenPreface(false, 'what time is it'), undefined)
})

test('auto: short chit-chat goes fast', () => {
  for (const t of ['hey how are you', 'thanks, that was great', 'tell me a joke', "I'm feeling kind of tired", 'good morning', 'yeah sounds good', 'why is the sky blue'])
    assert.deepEqual(auto(t), { model: H, fast: true }, t)
})
test('auto: anything that smells of tools, data, links, length stays on the Bot model', () => {
  for (const t of ["what's on my calendar", 'check my email', 'remind me to call mom', 'what is the weather', 'any news today', 'send a message to Sam', 'open the file', 'look up the price of gold',
    'see https://example.com', 'read ~/notes', 'call 555 123 4567', '', 'tell me about the history of the roman empire and how it fell over many centuries please', 'x'.repeat(130)])
    assert.deepEqual(auto(t), { model: S, fast: false }, t)
})
test('same never routes; fast always does when the provider has a small model', () => {
  assert.deepEqual(routeVoiceModel({ mode: 'same', text: 'hi', botModel: S, low: H }), { model: S, fast: false })
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'tell me about the history of the roman empire and how it fell over many centuries please', botModel: S, low: H }), { model: H, fast: true })
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: "what's on my calendar", botModel: S, low: H }), { model: S, fast: false }) // tools: never the small model
  assert.deepEqual(routeVoiceModel({ mode: 'auto', text: "what's on my calendar", botModel: S, low: H, lookup: true }), { model: H, fast: true })
  assert.deepEqual(routeVoiceModel({ mode: 'auto', text: 'send a message to Sam', botModel: S, low: H, handoff: true }), { model: H, fast: true })
})
test('never crosses providers; already-small models stay put', () => {
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'hi', botModel: 'openai:gpt-5', low: 'openai:gpt-6-luna' }), { model: 'openai:gpt-6-luna', fast: true })
  for (const m of [H, 'openai:gpt-6-luna', FIREWORKS_LOW]) assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'hi', botModel: m, low: m }), { model: m, fast: false })
})
test('a Background model on another provider is not used for a turn (the Bot\'s session would not continue)', () => {
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'hi', botModel: S, low: 'openai:gpt-6-luna' }), { model: S, fast: false })
})
test('fireworks routes to its small model; a listed set without it stays put', () => {
  const F = FIREWORKS_LOW, big = 'fireworks:accounts/fireworks/models/kimi-k2'
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'hi', botModel: big, low: F }), { model: F, fast: true })
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'hi', botModel: big, low: F, known: [big] }), { model: big, fast: false })
  assert.deepEqual(routeVoiceModel({ mode: 'fast', text: 'hi', botModel: big, low: F, known: [big, F] }), { model: F, fast: true })
})
