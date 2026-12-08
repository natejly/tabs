import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PROVIDER_PATHS } from '../renderer/src/assets/providers/paths'
import { ProviderLogo } from '../renderer/src/components/ProviderLogo'
import { makerOf, sessionMaker } from '../renderer/src/lib/makerOf'

const cases: [string, string][] = [
  ['anthropic:claude-sonnet-5-5', 'claude'], ['claude-cli:claude-haiku-5-5', 'claude'], ['Claude Sonnet 5.5', 'claude'],
  ['openai:gpt-6.1-sol', 'openai'], ['GPT-5 mini', 'openai'], ['openai:o3-mini', 'openai'], ['OpenAI Decisions (GPT-6 Luna)', 'openai'],
  ['local:gemma-3-1b', 'google'], ['Gemini 3 Pro', 'google'],
  ['fireworks:accounts/fireworks/models/grok-4', 'xai'],
  ['fireworks:accounts/fireworks/models/llama-v3p3-70b', 'meta'],
  ['fireworks:accounts/fireworks/models/mistral-large', 'mistral'], ['codestral-latest', 'mistral'],
  ['fireworks:accounts/fireworks/models/deepseek-v3', 'deepseek'],
  ['local:qwen3-1.7b', 'alibaba'],
  ['fireworks:accounts/fireworks/models/kimi-k2', 'moonshot'],
  ['fireworks:accounts/fireworks/models/glm-5p3-flash', 'zhipu'],
  ['fireworks:accounts/fireworks/models/minimax-m2', 'minimax'],
  ['nemotron-70b', 'nvidia'], ['phi-4', 'microsoft'], ['command-r-plus', 'cohere'],
]
test('makerOf maps a model to its maker, not its route', () => {
  for (const [m, maker] of cases) assert.equal(makerOf(m), maker, m)
})
test('makerOf is undefined for unknown models', () => {
  for (const m of ['local:default', 'acme:big', 'Command', '', undefined]) assert.equal(makerOf(m), undefined, String(m))
})
test('every maker has a clean logo path; unknown renders the fallback', () => {
  for (const [, maker] of cases) assert.ok(PROVIDER_PATHS[maker]?.length, maker)
  const html = renderToStaticMarkup(createElement(ProviderLogo, { model: 'anthropic:claude-x' }))
  assert.match(html, /aria-hidden="true"/); assert.match(html, /currentColor/); assert.doesNotMatch(html, /<script|<style|href/)
  assert.equal(renderToStaticMarkup(createElement(ProviderLogo, { model: 'acme:x', fallback: createElement('i') })), '<i></i>')
})
test('a coding session takes its maker from the model, else the engine', () => {
  assert.equal(sessionMaker('claude-opus-5-5', 'claude-code'), 'claude')
  assert.equal(sessionMaker('gpt-5.1-codex-max', 'codex'), 'openai')
  assert.equal(sessionMaker(undefined, 'codex'), 'openai')
  assert.equal(sessionMaker('', 'claude-code'), 'claude')
  assert.equal(sessionMaker(undefined, 'cursor'), undefined)
  assert.equal(sessionMaker(undefined, 'cursor-cli'), undefined, 'Cursor serves many makers: only its model id says which')
  assert.equal(sessionMaker('gpt-5', 'cursor-cli'), 'openai')
  assert.equal(sessionMaker('claude-4-sonnet', 'cursor-cli'), 'claude')
  assert.match(renderToStaticMarkup(createElement(ProviderLogo, { model: undefined, engine: 'codex' })), /provider-logo-openai/)
  assert.match(renderToStaticMarkup(createElement(ProviderLogo, { model: 'claude-opus-5-5', engine: 'claude-code' })), /provider-logo-claude/)
})
