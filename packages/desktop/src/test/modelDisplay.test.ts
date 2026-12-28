import assert from 'node:assert/strict'
import test from 'node:test'
import { idName, listedName, modelDisplay, namesOf } from '../renderer/src/lib/modelDisplay'

test('one friendly model name, never a raw id', () => {
  assert.equal(modelDisplay('anthropic:claude-opus-5-5'), 'Opus 5.5')
  assert.equal(modelDisplay('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(modelDisplay('claude-cli:claude-fable-5-2'), 'Fable 5.2')
  assert.equal(modelDisplay('claude-3-5-sonnet-20241022'), 'Sonnet 3.5')
  assert.equal(modelDisplay('claude-sonnet-4-5-20250929'), 'Sonnet 4.5')
  assert.equal(modelDisplay('sonnet'), 'Sonnet')
  assert.equal(modelDisplay('anthropic:claude-opus-5-5', 'Claude Opus 5.5'), 'Opus 5.5')
  assert.equal(modelDisplay('gpt-5.1-codex-max'), 'GPT-5.1 Codex Max')
  assert.equal(modelDisplay('auto', 'Auto'), 'Auto') // Cursor's listed default
  assert.equal(modelDisplay('sonnet-4', 'Claude 4 Sonnet'), '4 Sonnet')
  assert.equal(modelDisplay('gpt-5', 'GPT-5 (listed)'), 'GPT-5 (listed)')
})

test('an id nobody named reads as words, without its provider and folders', () => {
  assert.equal(modelDisplay('fireworks:accounts/fireworks/models/qwen3-coder-480b-a35b-instruct', 'qwen3-coder-480b-a35b-instruct'), 'Qwen3 Coder 480B A35B Instruct')
  assert.equal(modelDisplay('fireworks:accounts/fireworks/models/deepseek-v3p2'), 'DeepSeek V3.2')
  assert.equal(modelDisplay('fireworks:accounts/fireworks/models/glm-4p6', 'glm-4p6'), 'GLM 4.6')
  assert.equal(modelDisplay('gpt-oss-120b'), 'GPT-OSS 120B')
  assert.equal(modelDisplay('mixtral-8x7b-instruct'), 'Mixtral 8x7B Instruct')
  assert.equal(modelDisplay('local:qwen3:30b', 'qwen3:30b'), 'Qwen3 30B')
  assert.equal(modelDisplay('qwen3:30b'), 'Qwen3 30B') // a tag is no name
  assert.equal(modelDisplay('anthropic.claude-opus-5-5-v1:0'), 'Opus 5.5')
  assert.equal(modelDisplay('router:meta-llama/llama-3.3-70b-instruct', 'meta-llama/llama-3.3-70b-instruct'), 'Llama 3.3 70B Instruct')
})

test('a listed name stays as the provider wrote it', () => {
  assert.equal(listedName('anthropic:claude-opus-5-5', 'Claude Opus 5.5'), 'Claude Opus 5.5')
  assert.equal(listedName('openai:gpt-5.4-mini', 'GPT-5.4 mini'), 'GPT-5.4 mini')
  assert.equal(listedName('x:my-model', 'My own name'), 'My own name')
  assert.equal(listedName('x:my-model', 'my-model'), 'My Model')
})

test('a Claude id as each service writes it, versions, suffixes and all', () => {
  const says: Record<string, string> = {
    'local:anthropic/claude-sonnet-4.5': 'Sonnet 4.5', 'local:anthropic/claude-opus-5.6': 'Opus 5.6', 'claude-3.7-sonnet': 'Sonnet 3.7', 'router:anthropic/claude-3.5-haiku': 'Haiku 3.5',
    'claude-sonnet-4-20250514': 'Sonnet 4', 'claude-opus-4-6-fast': 'Opus 4.6 Fast', 'router:anthropic/claude-3.7-sonnet:thinking': 'Sonnet 3.7 Thinking', 'claude-3-5-sonnet-latest': 'Sonnet 3.5',
    'claude-opus-5-5[1m]': 'Opus 5.5 (1M)', 'opus[1m]': 'Opus (1M)', 'us.anthropic.claude-opus-5-5-v1:0': 'Opus 5.5', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0': 'Sonnet 4.5', 'claude-sonnet-4-5@20250929': 'Sonnet 4.5',
    'claude-2.1': 'Claude 2.1', 'claude-opus-5-5-medium': 'Opus 5.5 Medium',
  }
  for (const [id, name] of Object.entries(says)) assert.equal(modelDisplay(id), name, id)
})

test('a model that only mentions a Claude family keeps its own name', () => {
  assert.equal(modelDisplay('local:hf.co/TeichAI/Qwen3-14B-Claude-4.5-Opus-High-Reasoning-Distill-GGUF:Q4_K_M'), 'Qwen3 14B Claude 4.5 Opus High Reasoning Distill GGUF Q4_K_M')
  assert.equal(modelDisplay('local:opus-mt-en-de'), 'Opus Mt En De')
})

test('tags, folders and odd ids: never empty, never only the tag', () => {
  assert.equal(modelDisplay('local:llama3.2:latest', 'llama3.2:latest'), 'Llama3.2')
  assert.equal(listedName('local:llama3.2:latest', 'llama3.2:latest'), 'Llama3.2') // the list and the button agree
  assert.equal(idName('glm-4.7:cloud'), 'GLM 4.7 Cloud')
  assert.equal(idName('mistral:latest'), 'Mistral')
  assert.equal(modelDisplay('local:/models/llama-3/', '/models/llama-3/'), 'Llama 3')
  assert.equal(modelDisplay('local:/models/Qwen3-8B-Q4_K_M.gguf', 'Qwen3-8B-Q4_K_M'), 'Qwen3 8B Q4_K_M')
  for (const id of ['', ':', '/', '//', '-', 'local:', 'local:/', '_', '模型-7b', 'a:b:c']) assert.equal(typeof modelDisplay(id), 'string', id)
  for (const id of [':', '/', '-', 'local:/', '_', '模型-7b']) assert.ok(modelDisplay(id).length > 0, id)
})

test('a short label gives way to the version in the id, an own name does not', () => {
  assert.equal(modelDisplay('claude-opus-5-6', 'Opus'), 'Opus 5.6')
  assert.equal(modelDisplay('claude-opus-5-6', 'Work Opus'), 'Work Opus')
  assert.equal(modelDisplay('opus', 'Opus'), 'Opus')
})

test('two of one list that would read the same are told apart', () => {
  const names = (rows: { id: string; label: string }[]) => [...namesOf(rows, (r) => listedName(r.id, r.label)).values()]
  assert.deepEqual(names([{ id: 'x:claude-opus-5-5', label: 'claude-opus-5-5' }, { id: 'x:us.anthropic.claude-opus-5-5-v1:0', label: 'us.anthropic.claude-opus-5-5-v1:0' }, { id: 'x:gpt-5.5', label: 'gpt-5.5' }]), ['Opus 5.5 (claude-opus-5-5)', 'Opus 5.5 (us.anthropic.claude-opus-5-5-v1:0)', 'GPT-5.5'])
  assert.deepEqual(names([{ id: 'x:a-1', label: 'Same' }, { id: 'x:a-2', label: 'Same' }]), ['Same (a-1)', 'Same (a-2)'])
})
