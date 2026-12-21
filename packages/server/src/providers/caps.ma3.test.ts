import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ModelInfo } from '@boathouse/protocol'
import { capsInfo, capsOf, matchesFamily, VISION_IDS } from './caps.js'
import { fireworksCaps } from './fireworks.js'
import { noteModels, setModelConfig } from './registry.js'

afterEach(() => setModelConfig(undefined, undefined))

type Field = 'tools' | 'documents' | 'parallelTools' | 'imageResults' | 'structuredOutput'

test('MA-3 1: each new field is override > list > table > default, and `from` says which', () => {
  // `tools` is the only one a model list can say today; the rest are override > table.
  assert.equal(capsOf('local:foo-x').tools, true)
  assert.equal(capsInfo('local:foo-x').from.tools, 'built-in')
  noteModels([{ id: 'local:foo-x', label: 'foo-x', tools: false } as ModelInfo])
  assert.equal(capsOf('local:foo-x').tools, false)
  assert.equal(capsInfo('local:foo-x').from.tools, 'provider')
  setModelConfig(undefined, { 'local:foo-x': { tools: true } })
  assert.equal(capsOf('local:foo-x').tools, true)
  assert.equal(capsInfo('local:foo-x').from.tools, 'override')
  const base: Record<Field, boolean> = { tools: true, documents: false, parallelTools: false, imageResults: false, structuredOutput: false }
  for (const k of ['documents', 'parallelTools', 'imageResults', 'structuredOutput'] as Field[]) {
    setModelConfig(undefined, undefined)
    assert.equal(capsOf('local:zzz')[k], base[k], k)
    assert.equal(capsInfo('local:zzz').from[k], 'built-in', k)
    setModelConfig(undefined, { 'local:zzz': { [k]: !base[k] } })
    assert.equal(capsOf('local:zzz')[k], !base[k], k)
    assert.equal(capsInfo('local:zzz').from[k], 'override', k)
  }
})

test('MA-3 2: the family table reads current families, not a bare "vl"', () => {
  for (const id of ['gemma3:12b', 'gemma-3-27b', 'qwen2.5-vl:7b', 'qwen3-vl:8b', 'llama3.2-vision', 'llava:13b', 'pixtral-12b', 'minicpm-v:8b']) {
    assert.equal(capsOf(`local:${id}`).vision, true, id)
    assert.equal(capsInfo(`local:${id}`).visionKnown, true, id)
    assert.equal(capsInfo(`local:${id}`).from.vision, 'built-in', id)
  }
  for (const id of ['shelvl', 'mistral-7b', 'llama3.1:8b']) assert.equal(capsOf(`local:${id}`).vision, false, id)
  assert.equal(capsInfo('local:mistral-7b').visionKnown, true) // a known text-only family
  const unknown = capsInfo('local:some-new-model')
  assert.equal(unknown.vision, false)
  assert.equal(unknown.visionKnown, false)
  assert.equal(unknown.from.vision, 'unknown')
  assert.equal(matchesFamily(VISION_IDS, 'shelvl'), undefined)
})

test('MA-3 3: a model list that reports modalities beats the table, both ways', () => {
  noteModels([{ id: 'local:gemma3:12b', label: 'g', vision: false }, { id: 'local:some-new-model', label: 'n', vision: true }] as ModelInfo[])
  assert.equal(capsOf('local:gemma3:12b').vision, false)
  assert.equal(capsInfo('local:gemma3:12b').from.vision, 'provider')
  assert.equal(capsOf('local:some-new-model').vision, true)
  assert.equal(capsInfo('local:some-new-model').visionKnown, true)
  assert.equal(capsOf('local:some-new-model').imageResults, true) // follows a listed vision
})

test('MA-3 4: a path-prefixed hosted id resolves on its last segment', () => {
  // A local server pointed at a hosted endpoint (OpenRouter-style ids). Custom provider prefixes themselves run on the Claude plan today (splitModel), so `local:` is the endpoint path.
  assert.equal(capsOf('local:google/gemini-2.5-flash').vision, true)
  assert.equal(capsOf('local:qwen/qwen2.5-vl-72b').vision, true)
  assert.equal(capsOf('local:meta/llama-3.1-8b').vision, false)
  assert.equal(capsInfo('local:mystery/model').visionKnown, false)
})

test('MA-3 5: defaults per provider', () => {
  assert.equal(capsOf('cursor:auto').imageResults, false)
  assert.equal(capsOf('grok:default').imageResults, false)
  assert.equal(capsOf('claude-cli:claude-opus-5-5').imageResults, true)
  assert.equal(capsOf('openai:gpt-5').imageResults, true)
  assert.equal(capsOf('local:llava:13b').imageResults, true)
  assert.equal(capsOf('local:llama3.1:8b').imageResults, false)
  assert.equal(capsOf('local:llava:13b').structuredOutput, false)
  assert.equal(capsOf('openai:gpt-5').structuredOutput, true)
  assert.equal(capsOf('cursor:auto').structuredOutput, false)
})

test('MA-3 8: fireworksCaps(model).images is capsOf(model).vision for every id (no private rule)', () => {
  for (const id of ['gemma3:12b', 'qwen2.5-vl:7b', 'llama3.1:8b', 'mistral-7b', 'accounts/fireworks/models/qwen2p5-vl-32b-instruct', 'some-new-model']) {
    assert.equal(fireworksCaps(id).images, capsOf(`local:${id}`).vision, id)
  }
  setModelConfig(undefined, { 'local:llama3.1:8b': { vision: true } })
  assert.equal(fireworksCaps('llama3.1:8b').images, true) // the owner's word reaches this wire too
})

test('MA-3 15: price lookup names no plugin id: models.ts has none, caps.ts keeps its one old window default', () => {
  const dir = dirname(fileURLToPath(import.meta.url))
  const count = (f: string) => (readFileSync(join(dir, f), 'utf8').match(/'local'/g) ?? []).length
  assert.equal(count('models.ts'), 0)
  assert.ok(count('caps.ts') <= 1)
})

test('MA-3 14: the family tables live in caps.ts only', () => {
  const dir = dirname(fileURLToPath(import.meta.url))
  const files = [
    ...readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'caps.ts').map((f) => join(dir, f)),
    join(dir, '..', 'plugins', 'computer', 'index.ts'),
  ]
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    assert.ok(!/gemma-\?3|llava|\|vl\||vl\|vision|CUSTOM_VISION|(?:const|let) VISION\b/.test(src), `${f} carries a model-family rule; it belongs in caps.ts`)
    assert.ok(!/provider === 'cursor'|provider === 'grok'/.test(src) || !f.endsWith('computer/index.ts'), `${f} gates by provider name`)
  }
})
