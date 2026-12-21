import assert from 'node:assert/strict'
import fs from 'node:fs'
import { afterEach, beforeEach, test } from 'node:test'
import { tierModel as routed } from '../routing.js'
import { FIREWORKS_LOW, migrateOpenAi, OPENAI_CHEAP, OPENAI_DEFAULT, tierModel } from './models.js'
import { clearListedForTest, noteModels, setModelConfig } from './registry.js'

beforeEach(() => clearListedForTest())
afterEach(() => { clearListedForTest(); setModelConfig(undefined, undefined) })

const rows = (provider: string, ids: string[], extra: Record<string, object> = {}) => ids.map((id) => ({ id: `${provider}:${id}`, label: id, ...extra[id] }))

test('MA-5-1: no list cached keeps the table exactly', () => {
  assert.equal(tierModel('openai', 'low'), OPENAI_CHEAP)
  assert.equal(tierModel('fireworks', 'low'), FIREWORKS_LOW)
  assert.equal(tierModel('local', 'low'), 'local:default')
  assert.equal(tierModel('claude-cli', 'low'), 'claude-cli:claude-sonnet-5-5')
  assert.equal(tierModel('mine', 'low', 'mine:own'), 'mine:own')
})

test('MA-5-1: the cheapest priced listed model wins for OpenAI', () => {
  noteModels(rows('openai', ['gpt-6.1-sol', 'gpt-5-nano', 'gpt-5-mini']))
  assert.equal(tierModel('openai', 'low'), 'openai:gpt-5-nano')
})

test('MA-5-1: Claude providers keep their rows even if something is listed', () => {
  noteModels(rows('claude-cli', ['claude-haiku-5-5', 'claude-opus-5-5']))
  assert.equal(tierModel('claude-cli', 'low'), 'claude-cli:claude-sonnet-5-5')
})

test('MA-5-1: unpriced local models: smallest size hint, else the first that is not a bigger sibling, non-chat skipped', () => {
  noteModels(rows('local', ['llama3-70b', 'qwen2.5-7b', 'phi-3-mini']))
  assert.equal(tierModel('local', 'low'), 'local:phi-3-mini')
  clearListedForTest()
  noteModels(rows('local', ['llama3-70b', 'qwen2.5-7b', 'llama3-8b']))
  assert.equal(tierModel('local', 'low'), 'local:qwen2.5-7b')
  clearListedForTest()
  noteModels(rows('local', ['nomic-embed-text', 'big-large', 'plain']))
  assert.equal(tierModel('local', 'low'), 'local:plain', 'embeddings and "large" siblings are skipped')
})

test('MA-5-1: a custom provider with a priced list gets its cheapest; with no list its own model', () => {
  assert.equal(tierModel('acme', 'low', 'acme:big'), 'acme:big')
  noteModels(rows('acme', ['big', 'cheap'], { big: { priceIn: 5, priceOut: 15 }, cheap: { priceIn: 0.1, priceOut: 0.2 } }))
  assert.equal(tierModel('acme', 'low', 'acme:big'), 'acme:cheap')
})

test('MA-5-2: medium: a local or custom Bot keeps its own model; claude-cli and openai use their rows', () => {
  assert.equal(tierModel('local', 'medium', 'local:mine'), 'local:mine')
  assert.equal(tierModel('acme', 'medium', 'acme:x'), 'acme:x')
  assert.equal(routed('medium', 'local:mine', 'local:low'), 'local:mine')
  assert.equal(routed('medium', 'cursor:auto', 'x'), 'cursor:auto')
  assert.equal(routed('medium', 'openai:gpt-5-mini', 'x'), OPENAI_DEFAULT)
  assert.equal(routed('medium', 'claude-cli:claude-haiku-5-5', 'x'), 'claude-cli:claude-opus-5-5')
  assert.equal(routed('low', 'local:mine', 'local:low'), 'local:low')
  assert.equal(routed('high', 'local:mine', 'local:low'), 'local:mine')
})

test('MA-5-3: migrateOpenAi rewrites only an id the provider no longer lists; no list means no rewrite', () => {
  assert.equal(migrateOpenAi('openai:gpt-4.1'), 'openai:gpt-4.1', 'offline at boot: left alone')
  assert.equal(migrateOpenAi('openai:gpt-5-mini', true), 'openai:gpt-5-mini')
  noteModels(rows('openai', ['gpt-6.1-terra', 'gpt-5-mini']))
  assert.equal(migrateOpenAi('openai:gpt-5-mini', true), 'openai:gpt-5-mini', 'still listed: kept even in a cheap slot')
  assert.equal(migrateOpenAi('openai:gpt-4.1'), OPENAI_DEFAULT, 'absent from the list and an old generation')
  assert.equal(migrateOpenAi('openai:gpt-4o-mini', true), OPENAI_CHEAP)
  assert.equal(migrateOpenAi('openai:gpt-6.2-sol'), 'openai:gpt-6.2-sol', 'a plan-only newer id passes through')
  assert.equal(migrateOpenAi('local:x', true), 'local:x')
})

test('MA-5 source scan: routing.ts names no model id, and models.ts names them only in the tables', () => {
  const dir = new URL('../', import.meta.url)
  const ID = /['"`](?:claude|gpt|glm|llama|qwen|gemma)-[\w.-]*\d[\w.-]*['"`]|(?:openai|fireworks|claude-cli|anthropic|local):[\w/.-]+['"`]/
  assert.equal(ID.test(fs.readFileSync(new URL('routing.ts', dir), 'utf8')), false)
  assert.equal(/MEDIUM\b/.test(fs.readFileSync(new URL('routing.ts', dir), 'utf8')), false)
  const src = fs.readFileSync(new URL('providers/models.ts', dir), 'utf8').split('\n')
  const tierFn = src.findIndex((l) => l.startsWith('const SIZE_WORD'))
  const end = src.findIndex((l, i) => i > tierFn && l.startsWith('/** Fireworks ids drop'))
  assert.ok(tierFn > 0 && end > tierFn)
  const logic = src.slice(tierFn, end).join('\n')
  assert.equal(ID.test(logic), false, 'the tier logic holds no model id')
})
