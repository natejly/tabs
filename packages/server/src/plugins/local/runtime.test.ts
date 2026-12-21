import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import local, { localEmbedCold, setListedForTest, setRuntimeForTest } from './index.js'
import { setLlamaPath } from '../retrieval/llama.js'
import { classify8080, detectRuntime, embedAt, listAt, localQuickReady, setCachedStatus, pickRuntime, type RuntimeRow } from './runtime.js'
import type { LocalRuntime } from '../../slots.js'
import { setPlanConfig } from '../claude-plan/status.js'
import { REVIEWER_MODEL } from '@boathouse/protocol'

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

test('sign-in providers keep their own low tier when a local server runs; a signed-out OpenAI Bot falls back to a model the server lists', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setRuntimeForTest(ctx, { id: 'ollama', model: 'm' } as unknown as LocalRuntime)
    const stop = await local.start!(ctx)
    await new Promise((r) => setTimeout(r, 50)) // start() wires lowFallback after a lazy import
    assert.equal(ctx.settings.lowModel(ctx.agents.update(ctx.agents.ensureMain().id, { model: 'openai:gpt-5' })), 'openai:gpt-6.1-terra') // nothing listed: no invented id
    setListedForTest(ctx, [{ id: 'local:llama3', label: 'llama3' }])
    const a = ctx.agents.ensureMain()
    setPlanConfig(ctx, { enabled: true }) // plan on: the Claude Bot keeps its own tier (MA-5-7 covers plan off)
    const on = (model: string) => ctx.agents.update(a.id, { model })
    assert.equal(ctx.settings.lowModel(on('claude-cli:claude-opus-5-5')), 'claude-cli:claude-sonnet-5-5')
    assert.notEqual(ctx.settings.lowModel(on('opencode:x/y')), 'local:llama3')
    assert.notEqual(ctx.settings.lowModel(on('grok:grok-5')), 'local:llama3')
    assert.equal(ctx.settings.lowModel(on('openai:gpt-5')), 'local:llama3')
    ;(stop as (() => void) | void)?.()
  } finally { setRuntimeForTest(ctx, undefined); cleanup() }
})

test('MA-5-7: a claude-cli Bot with the plan off and a local server running gets a local Background model; plan on, no server, or an owner pick change nothing', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setRuntimeForTest(ctx, { id: 'ollama', model: 'm' } as unknown as LocalRuntime)
    const stop = await local.start!(ctx)
    await new Promise((r) => setTimeout(r, 50))
    setListedForTest(ctx, [{ id: 'local:llama3', label: 'llama3' }])
    const a = ctx.agents.update(ctx.agents.ensureMain().id, { model: 'claude-cli:claude-opus-5-5' })
    setPlanConfig(ctx, { enabled: true })
    assert.equal(ctx.settings.lowModel(a), 'claude-cli:claude-sonnet-5-5', 'plan on: its own tier')
    setPlanConfig(ctx, { enabled: false })
    assert.equal(ctx.settings.lowModel(a), 'local:llama3')
    assert.equal(ctx.settings.modelFor(a), 'claude-cli:claude-opus-5-5', 'the Bot model never changes')
    ctx.settings.put({ reviewerModel: 'openai:gpt-5' }, 'owner')
    assert.equal(ctx.settings.lowModel(a), 'openai:gpt-5', 'the owner pick comes first')
    ctx.settings.put({ reviewerModel: REVIEWER_MODEL }, 'owner')
    assert.notEqual(ctx.settings.lowModel(ctx.agents.update(a.id, { model: 'cursor:auto' })), 'local:llama3')
    ;(stop as (() => void) | void)?.()
  } finally { setRuntimeForTest(ctx, undefined); cleanup() }
})

test('MA-3 10: listAt fills vision and tools from what hosts publish, and an odd shape adds nothing', async () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
  const g = (async () => json({ data: [
    { id: 'or-vl', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'temperature'], context_length: 8192 },
    { id: 'or-text', architecture: { input_modalities: ['text'] }, supported_parameters: ['temperature'] },
    { id: 'lms-vlm', capabilities: ['vision', 'tool_use'] },
    { id: 'lms-obj', capabilities: { vision: false, tool_use: true } },
    { id: 'mods', modalities: { input: ['text', 'image'] } },
    { id: 'odd', capabilities: 7, architecture: 'x', modalities: 'y', supported_parameters: 'z' },
  ] })) as unknown as typeof fetch
  assert.deepEqual(await listAt('http://x/v1', g), [
    { id: 'or-vl', label: 'or-vl', contextWindow: 8192, vision: true, tools: true },
    { id: 'or-text', label: 'or-text', vision: false, tools: false },
    { id: 'lms-vlm', label: 'lms-vlm', vision: true, tools: true },
    { id: 'lms-obj', label: 'lms-obj', vision: false, tools: true },
    { id: 'mods', label: 'mods', vision: true },
    { id: 'odd', label: 'odd' },
  ])
  const shows: Record<string, unknown> = { v: { capabilities: ['completion', 'vision', 'tools'], parameters: 'num_ctx 4096' }, t: { capabilities: ['completion'] } }
  const f = (async (url: string, init?: RequestInit) => (url.endsWith('/api/tags') ? json({ models: [{ name: 'v' }, { name: 't' }] }) : json(shows[JSON.parse(String(init?.body)).model]))) as unknown as typeof fetch
  assert.deepEqual(await listAt('http://127.0.0.1:11434/v1', f), [{ id: 'v', label: 'v', contextWindow: 4096, vision: true, tools: true }, { id: 't', label: 't', vision: false, tools: false }])
})

test('listAt reads each model\'s window: Ollama /api/show (num_ctx wins over the architecture maximum), then OpenAI-style list fields', async () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
  const shows: Record<string, unknown> = { a: { parameters: 'num_ctx 16384', model_info: { 'llama.context_length': 131072 } }, b: { model_info: { 'qwen3.context_length': 40960 } }, c: {} }
  const f = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] })
    return json(shows[JSON.parse(String(init?.body)).model])
  }) as unknown as typeof fetch
  assert.deepEqual(await listAt('http://127.0.0.1:11434/v1', f), [{ id: 'a', label: 'a', contextWindow: 16384 }, { id: 'b', label: 'b', contextWindow: 40960 }, { id: 'c', label: 'c' }])
  const g = (async () => json({ data: [{ id: 'vllm', max_model_len: 32768 }, { id: 'lms', max_context_length: 8192 }, { id: 'llama', meta: { n_ctx_train: 4096 } }, { id: 'plain' }] })) as unknown as typeof fetch
  assert.deepEqual(await listAt('http://x/v1', g), [{ id: 'vllm', label: 'vllm', contextWindow: 32768 }, { id: 'lms', label: 'lms', contextWindow: 8192 }, { id: 'llama', label: 'llama', contextWindow: 4096 }, { id: 'plain', label: 'plain' }])
})

test('embedAt: a 404 from the server says which model is missing, not just "local model 404"', async () => {
  const f = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch
  await assert.rejects(embedAt('http://x/v1', ['a'], { model: 'embeddinggemma' }, 'local', f), /local model 404: the server has no model "embeddinggemma" for \/embeddings/)
  const g = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch
  await assert.rejects(embedAt('http://x/v1', ['a'], undefined, 'local', g), /^Error: local model 500$/)
})
