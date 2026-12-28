import assert from 'node:assert/strict'
import test from 'node:test'
import { listedName, modelDisplay } from '../renderer/src/lib/modelDisplay'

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
