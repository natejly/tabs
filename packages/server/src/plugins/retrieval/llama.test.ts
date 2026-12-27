import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { LlamaEmbedder, LlamaServer, TOO_OLD, llamaCandidates, llamaInfo, llamaPath, llamaRerank, noLlamaHint, setLlamaPath, embedServer } from './llama.js'
import retrieval from './index.js'
import { makeCtx, FakeClaude } from '../../testutil.js'

test('llamaRerank returns null when no model is configured', async () => {
  const prev = process.env.BOATHOUSE_LLAMA_RERANKER
  delete process.env.BOATHOUSE_LLAMA_RERANKER
  try { assert.equal(await llamaRerank('q', ['a', 'b']), null) } finally { if (prev === undefined) delete process.env.BOATHOUSE_LLAMA_RERANKER; else process.env.BOATHOUSE_LLAMA_RERANKER = prev }
})

test('missing llama-server explains how to install it', async () => {
  setLlamaPath(null)
  await assert.rejects(new LlamaServer(() => []).ensure(), /brew install llama\.cpp/)
  setLlamaPath(undefined)
})

test('embeddings client batches by 16, prefixes queries, returns unit 256-d vectors', async () => {
  const seen: string[][] = []
  const srv = http.createServer((req, res) => {
    let b = ''
    req.on('data', (d) => (b += d))
    req.on('end', () => {
      const input = JSON.parse(b).input as string[]
      seen.push(input)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ data: input.map((_, i) => ({ index: i, embedding: Array.from({ length: 768 }, (_, k) => k + i + 1) })) }))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  const e = new LlamaEmbedder({ ensure: async () => ({ port }) })
  const out = await e.embed(Array.from({ length: 40 }, (_, i) => `t${i}`), 'query')
  srv.close()
  assert.deepEqual(seen.map((s) => s.length), [16, 16, 8])
  assert.equal(seen[0]![0], 'task: search result | query: t0')
  assert.equal(out.length, 40)
  assert.equal(out[0]!.length, 256)
  assert.ok(Math.abs(Math.hypot(...out[7]!) - 1) < 1e-5)
  const docs = http.createServer((_, r) => r.end())
  docs.close()
})

test('real engine ranks a similar pair above an unrelated one', { skip: process.env.BOATHOUSE_EVAL_LOCAL !== '1' || !llamaPath() }, async () => {
  try {
    const [a, b, c] = await new LlamaEmbedder().embed(['The cat sat on the sofa.', 'A kitten is resting on the couch.', 'Quarterly tax filing deadlines for LLCs.'], 'document')
    const cos = (x: Float32Array, y: Float32Array) => x.reduce((s, v, i) => s + v * y[i]!, 0)
    console.log('cos similar', cos(a!, b!), 'unrelated', cos(a!, c!))
    assert.ok(cos(a!, b!) > cos(a!, c!))
  } finally { embedServer.stop() }
})

test('a binary that rejects the model architecture maps to the too-old message', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-llama-'))
  const bin = path.join(dir, 'llama-server')
  fs.writeFileSync(bin, "#!/bin/sh\n[ \"$1\" = --version ] && exit 0\necho \"E llama_model_load: error loading model: unknown model architecture: 'gemma-embedding2'\" >&2\nexit 1\n", { mode: 0o755 })
  setLlamaPath(bin)
  try {
    await assert.rejects(new LlamaServer(() => ['--embeddings']).ensure(), (e: Error) => e.message === TOO_OLD)
  } finally { setLlamaPath(undefined); fs.rmSync(dir, { recursive: true }) }
})

test('stop() during startup ends the ready-poll and leaves the server off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-llama-'))
  const bin = path.join(dir, 'llama-server')
  fs.writeFileSync(bin, '#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec sleep 30\n', { mode: 0o755 })
  setLlamaPath(bin)
  try {
    const s = new LlamaServer(() => ['--embeddings'])
    const p = s.ensure()
    await new Promise((r) => setTimeout(r, 300))
    s.stop()
    await assert.rejects(p, /stopped/)
    assert.equal(s.state(), 'off')
  } finally { setLlamaPath(undefined); fs.rmSync(dir, { recursive: true }) }
})

test('lookup order: env, Homebrew, PATH, bundled', () => {
  const env = process.env.BOATHOUSE_LLAMA_SERVER, res = (process as { resourcesPath?: string }).resourcesPath
  process.env.BOATHOUSE_LLAMA_SERVER = '/x/llama-server'
  ;(process as { resourcesPath?: string }).resourcesPath = '/app/res'
  try {
    assert.deepEqual(llamaCandidates(), ['/x/llama-server', '/app/res/bin/llama-server', '/opt/homebrew/bin/llama-server', '/usr/local/bin/llama-server', 'llama-server'])
  } finally {
    if (env === undefined) delete process.env.BOATHOUSE_LLAMA_SERVER; else process.env.BOATHOUSE_LLAMA_SERVER = env
    ;(process as { resourcesPath?: string }).resourcesPath = res
  }
})

test('first working candidate wins and its build number is captured; a miss is re-probed after the TTL, a hit is kept', () => {
  setLlamaPath(undefined)
  try {
    let calls = 0, brewed = false
    const probe = (c: string) => { calls++; return brewed && c === '/opt/homebrew/bin/llama-server' ? 'version: 6789 (abc123)\nbuilt with clang' : null }
    assert.equal(llamaInfo({ now: 1_000, probe }), null)
    const n = calls
    assert.equal(llamaInfo({ now: 5_000, probe }), null)
    assert.equal(calls, n) // inside the TTL: not probed again
    brewed = true // `brew install llama.cpp` finished
    assert.deepEqual(llamaInfo({ now: 100_000, probe }), { path: '/opt/homebrew/bin/llama-server', version: '6789' })
    const m = calls
    llamaInfo({ now: 200_000, probe })
    assert.equal(calls, m) // hit cached
  } finally { setLlamaPath(undefined) }
})

test('Settings status for a missing llama-server gives the brew command, or Homebrew first when brew is absent', () => {
  assert.match(noLlamaHint(true), /`brew install llama\.cpp`/)
  assert.doesNotMatch(noLlamaHint(true), /brew\.sh/)
  assert.match(noLlamaHint(false), /https:\/\/brew\.sh.*brew install llama\.cpp/)
  const m = makeCtx(new FakeClaude([]))
  setLlamaPath(null)
  try {
    const st = retrieval.provides!.find((p) => p.id === 'local')!.status!(m.ctx)
    assert.equal(st.state, 'needs_connection')
    assert.match(st.state === 'needs_connection' ? st.hint ?? '' : '', /No local model/)
  } finally { setLlamaPath(undefined); m.cleanup() }
})

test('idle stop: a ready server stops after idleMs without a request, and the next ensure() restarts it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-llama-'))
  const bin = path.join(dir, 'srv')
  fs.writeFileSync(bin, `#!/bin/sh\nexec node -e "require('http').createServer((q,r)=>r.end('ok')).listen(+process.argv[1],'127.0.0.1')" $1\n`, { mode: 0o755 })
  const s = new LlamaServer(() => [], 10_000, { name: 'fake', bin: () => bin, fixed: (p) => [String(p)], health: '/' })
  s.idleMs = 1000
  try {
    const a = await s.ensure()
    assert.equal(s.state(), 'ready')
    await new Promise((r) => setTimeout(r, 300))
    await s.ensure() // a request resets the idle clock
    await new Promise((r) => setTimeout(r, 600))
    assert.equal(s.state(), 'ready')
    await new Promise((r) => setTimeout(r, 700))
    assert.equal(s.state(), 'off')
    const b = await s.ensure()
    assert.equal(s.state(), 'ready')
    assert.ok(a.port && b.port)
  } finally { s.stop(); fs.rmSync(dir, { recursive: true }) }
})

test('embed model: downloaded to the models dir with progress before the server starts; -m replaces -hf', async () => {
  const { setModelsDir, embedDownload, MODEL_FILE } = await import('./llama.js')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'))
  const prev = process.env.BOATHOUSE_LLAMA_MODEL
  delete process.env.BOATHOUSE_LLAMA_MODEL
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response('nope', { status: 503 })) as typeof fetch
  setModelsDir(dir)
  const bin = path.join(dir, 'llama-server'), ran = path.join(dir, 'ran')
  fs.writeFileSync(bin, `#!/bin/sh\necho "$@" >> '${ran}'\n`, { mode: 0o755 })
  try {
    setLlamaPath(null)
    await assert.rejects(embedServer.ensure(), (e: Error) => e.message === noLlamaHint()) // no binary: the install line, and no 300 MB fetch
    setLlamaPath(bin)
    assert.equal(embedServer.state(), 'off')
    await assert.rejects(embedServer.ensure(), /Downloading the search model failed/)
    assert.equal(embedServer.state(), 'failed') // not retried for a minute
    assert.match(embedServer.error ?? '', /503/)
    assert.equal(embedDownload(), undefined)
    assert.ok(!fs.existsSync(path.join(dir, MODEL_FILE.name)) && !fs.existsSync(path.join(dir, `${MODEL_FILE.name}.part`)))
    assert.ok(!fs.existsSync(ran), 'the server is not started without its model')
  } finally { globalThis.fetch = realFetch; setLlamaPath(undefined); setModelsDir(undefined); fs.rmSync(dir, { recursive: true, force: true }); if (prev !== undefined) process.env.BOATHOUSE_LLAMA_MODEL = prev; embedServer.error = undefined }
})

test('embed model: the managed GGUF is hash-checked before start; the BOATHOUSE_LLAMA_MODEL override is not', async () => {
  const { setModelsDir, checkEmbedModel, MODEL_FILE } = await import('./llama.js')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'))
  const prev = process.env.BOATHOUSE_LLAMA_MODEL
  delete process.env.BOATHOUSE_LLAMA_MODEL
  setModelsDir(dir)
  try {
    const f = path.join(dir, MODEL_FILE.name)
    await checkEmbedModel() // no file: nothing to check
    fs.writeFileSync(f, 'not the model')
    process.env.BOATHOUSE_LLAMA_MODEL = '/some/user/model.gguf'
    await checkEmbedModel() // override: left alone
    assert.ok(fs.existsSync(f))
    delete process.env.BOATHOUSE_LLAMA_MODEL
    await assert.rejects(checkEmbedModel(), /integrity check/)
    assert.ok(!fs.existsSync(f) && fs.existsSync(`${f}.bad`)) // gone, so the next start downloads it again
  } finally { setModelsDir(undefined); if (prev !== undefined) process.env.BOATHOUSE_LLAMA_MODEL = prev; fs.rmSync(dir, { recursive: true }) }
})
