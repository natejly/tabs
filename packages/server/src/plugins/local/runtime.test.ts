import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { localEmbedCold, setRuntimeForTest } from './index.js'
import { setLlamaPath } from '../retrieval/llama.js'
import { classify8080, completionRows, detectRuntime, localQuickReady, setCachedStatus, pickRuntime, quickModelCached, resetQuickModelMemo, type RuntimeRow } from './runtime.js'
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

test('llama quick checks: build gate is a real build number, /completion rows parse in old and new shapes', async () => {
  assert.equal(localQuickReady('11146'), true)
  assert.equal(localQuickReady(''), false)
  const reply = (c: unknown) => (async () => new Response(JSON.stringify({ completion_probabilities: [c] }))) as typeof fetch
  const old = await completionRows('http://x', 'p', 2, reply({ probs: [{ tok_str: 'yes', prob: 0.9 }] }))
  const cur = await completionRows('http://x', 'p', 2, reply({ token: 'yes', logprob: -0.1, top_logprobs: [{ token: 'yes', logprob: -0.1 }, { token: 'no', logprob: -3 }] }))
  assert.equal(old[0]!.token, 'yes')
  assert.deepEqual(cur.map((r) => r.token), ['yes', 'no'])
})

test('quickModelCached looks in the llama.cpp cache dir only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llc-'))
  const prev = process.env.LLAMA_CACHE
  process.env.LLAMA_CACHE = dir
  try {
    assert.equal(quickModelCached('local:qwen3-1.7b'), false)
    fs.writeFileSync(path.join(dir, 'ggml-org_Qwen3-1.7B-GGUF_Qwen3-1.7B-Q8_0.gguf'), '')
    assert.equal(quickModelCached('local:qwen3-1.7b'), false) // memoized for 5 s
    resetQuickModelMemo()
    assert.equal(quickModelCached('local:qwen3-1.7b'), true)
    assert.equal(quickModelCached('local:gemma-3-1b'), false)
  } finally { if (prev === undefined) delete process.env.LLAMA_CACHE; else process.env.LLAMA_CACHE = prev; fs.rmSync(dir, { recursive: true, force: true }) }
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
