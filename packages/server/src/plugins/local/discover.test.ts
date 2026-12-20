import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRouter } from '../../providers/router.js'
import { discoverLocal, listAt } from './runtime.js'

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status })
/** llama.cpp on 8080, Ollama on 11434, LM Studio down, a custom server on 9090 that repeats a llama model id. */
const fake = (async (url: string) => {
  const u = String(url)
  if (u.startsWith('http://127.0.0.1:8080/props')) return json({})
  if (u.startsWith('http://127.0.0.1:8080/v1/models')) return json({ data: [{ id: 'qwen4', meta: { n_ctx_train: 32768 } }, { id: 'bge-embed' }] })
  if (u.startsWith('http://127.0.0.1:11434/api/tags')) return json({ models: [{ name: 'phi4:latest' }] })
  if (u.startsWith('http://127.0.0.1:11434/api/show')) return json({ parameters: 'num_ctx 8192' })
  if (u.startsWith('http://127.0.0.1:9090/v1/models')) return json({ data: [{ id: 'qwen4' }, { id: 'custom-1' }] })
  throw new Error('connection refused')
}) as typeof fetch

test('discoverLocal lists every running server, hides the ones that are down, skips embedding models and repeats', async () => {
  const { models, status } = await discoverLocal({ endpoint: 'http://127.0.0.1:9090', fetch: fake })
  assert.deepEqual(models.map((m) => [m.id, m.base, m.runtime]), [
    ['qwen4', 'http://127.0.0.1:8080/v1', 'llama'],
    ['phi4:latest', 'http://127.0.0.1:11434/v1', 'ollama'],
    ['custom-1', 'http://127.0.0.1:9090/v1', 'openai-compat'],
  ])
  assert.equal(models[0]!.contextWindow, 32768)
  assert.equal(models[1]!.contextWindow, 8192)
  assert.equal(status.get('lmstudio')!.running, false)
})

test('discoverLocal with nothing running lists nothing; the Other server is only probed when an address is set', async () => {
  const seen: string[] = []
  const down = (async (url: string) => { seen.push(String(url)); throw new Error('down') }) as typeof fetch
  assert.deepEqual((await discoverLocal({ fetch: down })).models, [])
  assert.ok(!seen.some((u) => u.includes(':9090')))
})

test('the owner pick is asked first and wins a duplicate model id', async () => {
  const { models } = await discoverLocal({ chosen: 'openai-compat', endpoint: 'http://127.0.0.1:9090', fetch: fake })
  assert.equal(models.find((m) => m.id === 'qwen4')!.base, 'http://127.0.0.1:9090/v1')
})

test('the router sends a local model to the base chosen for that model id', async () => {
  const hit: string[] = []
  const f = (async (url: string) => { hit.push(String(url)); return new Response('{}', { status: 400 }) }) as typeof fetch
  const bases: Record<string, string> = { 'local:qwen4': 'http://127.0.0.1:8080/v1', 'local:phi4:latest': 'http://127.0.0.1:11434/v1' }
  const router = createRouter(() => undefined, f, (m) => bases[m ?? ''] ?? '')
  const req = (model: string) => ({ model, system: 's', user: 'u', schema: {} }) as never
  for (const m of ['local:qwen4', 'local:phi4:latest']) await router.review(req(m)).catch(() => {})
  assert.deepEqual(hit, ['http://127.0.0.1:8080/v1/chat/completions', 'http://127.0.0.1:11434/v1/chat/completions'])
})

test('llama-server rows: the loaded window (n_ctx) beats the trained one, and a file path becomes a short label', async () => {
  const f = (async () => json({ data: [{ id: '/Users/me/models/Qwen4/UD-IQ2_M/Qwen4-35B-A3B-UD-IQ2_M-00001-of-00002.gguf', meta: { n_ctx: 32768, n_ctx_train: 1048576 } }] })) as typeof fetch
  const rows = await listAt('http://127.0.0.1:8080/v1', f)
  assert.deepEqual(rows, [{ id: '/Users/me/models/Qwen4/UD-IQ2_M/Qwen4-35B-A3B-UD-IQ2_M-00001-of-00002.gguf', label: 'Qwen4-35B-A3B-UD-IQ2_M', contextWindow: 32768 }])
})
