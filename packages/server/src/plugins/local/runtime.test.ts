import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import local, { localEmbedCold, setRuntimeForTest } from './index.js'
import { setLlamaPath } from '../retrieval/llama.js'
import { classify8080, detectRuntime, localQuickReady, setCachedStatus, pickRuntime, type RuntimeRow } from './runtime.js'
import type { LocalRuntime } from '../../slots.js'

const row = (id: string, p: Partial<RuntimeRow> = {}): RuntimeRow => ({ id, installed: false, running: false, logprobs: true, embeddings: true, ...p })

test('pickRuntime prefers llama for embeddings unless the owner picked another usable runtime', () => {
  const rows = [row('ollama', { running: true }), row('llama', { installed: true })]
  assert.equal(pickRuntime(rows, undefined, 'embeddings'), 'llama')
  assert.equal(pickRuntime(rows, 'auto', 'embeddings'), 'llama')
  assert.equal(pickRuntime(rows, 'ollama', 'embeddings'), 'ollama')
  assert.equal(pickRuntime(rows, undefined, 'logprobs'), 'ollama')
  assert.equal(pickRuntime(rows), 'ollama')
  assert.equal(pickRuntime([row('ollama', { running: true }), row('llama')], undefined, 'embeddings'), 'ollama')
})

test('pickRuntime keeps the owner choice, else the first runtime that can do the job', () => {
  const rows = [row('ollama', { installed: true, running: true }), row('llama', { installed: true }), row('lmstudio')]
  assert.equal(pickRuntime(rows, 'llama'), 'llama')
  assert.equal(pickRuntime(rows), 'ollama')
  assert.equal(pickRuntime(rows, 'lmstudio', 'logprobs'), 'ollama')
  assert.equal(pickRuntime([row('llama', { installed: true, logprobs: false }), row('ollama', { running: true })], 'llama', 'logprobs'), 'ollama')
  assert.equal(pickRuntime([row('mlx', { running: true, logprobs: false })], undefined, 'logprobs'), undefined)
  assert.equal(pickRuntime([row('openai-compat', { installed: true })], undefined, 'embeddings'), 'openai-compat')
})

test('port 8080 is llama.cpp when /props answers, otherwise MLX', () => {
  assert.equal(classify8080(true, true), 'llama')
  assert.equal(classify8080(false, true), 'mlx')
  assert.equal(classify8080(false, false), undefined)
})

test('detectRuntime reads the probe, not a hardcoded server', async () => {
  const f = (async (url: string) => new Response(String(url).includes('/api/tags') ? '{"models":[]}' : 'no', { status: String(url).includes('/api/tags') ? 200 : 404 })) as typeof fetch
  assert.deepEqual(await detectRuntime('ollama', { fetch: f, installed: false }), { installed: false, running: true })
  const down = (async () => { throw new Error('down') }) as typeof fetch
  assert.deepEqual(await detectRuntime('lmstudio', { fetch: down, installed: false }), { installed: false, running: false })
  const mlx = (async (url: string) => new Response('{}', { status: String(url).includes('/props') ? 404 : 200 })) as typeof fetch
  assert.deepEqual(await detectRuntime('mlx', { fetch: mlx }), { installed: true, running: true })
})

const rt = (logprobs?: LocalRuntime['logprobs']): LocalRuntime => ({
  detect: async () => ({ installed: true, running: true }),
  listModels: async () => [{ id: 'qwen', label: 'Qwen' }],
  chat: async () => ({ text: 'hi' }),
  complete: async () => ({ text: 'hi' }),
  ...(logprobs ? { logprobs } : {}),
})

test('llama quick checks: build gate is a real build number', () => {
  assert.equal(localQuickReady('11146'), true)
  assert.equal(localQuickReady(''), false)
})

test('embeddings ignore the dynamic slot default: unpicked + ollama running + llama installed -> llama', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setLlamaPath('/bin/true')
  setCachedStatus('ollama', { installed: true, running: true })
  try {
    assert.equal(ctx.slots.chosen('local-runtime'), 'ollama') // the dynamic default that used to pass for an owner pick
    assert.equal(localEmbedCold(ctx), true) // llama picked, its embed server is not up
    ctx.settings.put({ capabilities: { 'local-runtime': 'ollama' } }, 'owner')
    assert.equal(localEmbedCold(ctx), false) // an explicit pick still wins
  } finally {
    setLlamaPath(undefined)
    setCachedStatus('ollama', { installed: false, running: false })
    cleanup()
  }
})

test('sign-in providers keep their own low tier when a local server runs; an unkeyed API provider falls back to local:default', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setRuntimeForTest(ctx, { id: 'ollama', model: 'm' } as unknown as LocalRuntime)
    const stop = await local.start!(ctx)
    await new Promise((r) => setTimeout(r, 50)) // start() wires lowFallback after a lazy import
    const a = ctx.agents.ensureMain()
    const on = (model: string) => ctx.agents.update(a.id, { model })
    ctx.settings.keyed = () => false
    assert.equal(ctx.settings.lowModel(on('claude-cli:claude-opus-5-5')), 'claude-cli:claude-sonnet-5-5')
    assert.notEqual(ctx.settings.lowModel(on('opencode:x/y')), 'local:default')
    assert.equal(ctx.settings.lowModel(on('anthropic:claude-sonnet-5-5')), 'local:default')
    ;(stop as (() => void) | void)?.()
  } finally { setRuntimeForTest(ctx, undefined); cleanup() }
})
