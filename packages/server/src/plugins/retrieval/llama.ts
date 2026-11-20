import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { downloadFile, verifyPinned } from '../../download.js'
import { DIMS, QUERY_PREFIX, truncateNormalize, type Embedder } from './embedder.js'
import { offline } from '../../offline.js'

export const MODEL = { hf: 'ggml-org/embeddinggemma-2-GGUF:Q8_0', id: 'local:embeddinggemma-2-270m-q8' }
// Pinned HF commit of ggml-org/embeddinggemma-2-GGUF; sha256 = the LFS oid of the Q8_0 file there.
export const MODEL_FILE = {
  name: 'embeddinggemma-2-Q8_0.gguf',
  url: 'https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/58faf90940886df2d62be555c8765d00dac362c5/embeddinggemma-2-Q8_0.gguf',
  sha256: '2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135',
}
export const TOO_OLD = 'llama-server is too old for EmbeddingGemma 2: brew upgrade llama.cpp (or set BOATHOUSE_LLAMA_SERVER)'

const BREW = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']
export const hasBrew = (): boolean => BREW.some((p) => fs.existsSync(p))
export const NO_BREW = 'Needs llama-server: install Homebrew from https://brew.sh, then run `brew install llama.cpp` in Terminal (or set BOATHOUSE_LLAMA_SERVER)'
export const NO_LLAMA_BREW = 'Needs llama-server: run `brew install llama.cpp` in Terminal (or set BOATHOUSE_LLAMA_SERVER)'
export const noLlamaHint = (brew = hasBrew()): string => (brew ? NO_LLAMA_BREW : NO_BREW)

/** Where llama-server may live, best first: env override, the packaged app's bundle (a known-new build; Homebrew's may be too old for EmbeddingGemma 2), Homebrew (Apple silicon, Intel), PATH. */
export function llamaCandidates(): string[] {
  const res = (process as { resourcesPath?: string }).resourcesPath
  return [process.env.BOATHOUSE_LLAMA_SERVER, res ? `${res}/bin/llama-server` : undefined, '/opt/homebrew/bin/llama-server', '/usr/local/bin/llama-server', 'llama-server'].filter((c): c is string => !!c)
}
const probeBin = (c: string): string | null => {
  if (offline()) return null // sealed server: no llama-server runs
  const r = spawnSync(c, ['--version'], { encoding: 'utf8', timeout: 10_000 })
  return r.status === 0 ? `${r.stdout}\n${r.stderr}` : null
}
export interface LlamaInfo { path: string; /** llama.cpp build number from `--version` ('' when it did not print one). */ version: string }

const MISS_TTL = 15_000
let found: LlamaInfo | null | undefined
let missAt = 0
/** The llama-server this machine has (a hit is kept; a miss is re-probed after 15s so `brew install` is picked up without a restart). */
export function llamaInfo(o: { now?: number; probe?: (c: string) => string | null } = {}): LlamaInfo | null {
  const now = o.now ?? Date.now()
  if (found || (found === null && now - missAt < MISS_TTL)) return found
  const probe = o.probe ?? probeBin
  for (const c of llamaCandidates()) {
    const out = probe(c)
    if (out !== null) return (found = { path: c, version: /version:\s*(\d+)/i.exec(out)?.[1] ?? '' })
  }
  missAt = now
  return (found = null)
}
export const llamaPath = (): string | null => llamaInfo()?.path ?? null
/** Fills the llamaInfo cache without blocking the event loop (`llama-server --version` loads Metal and blocks ~125ms when first probed from a request). */
export async function warmLlamaInfo(): Promise<void> {
  if (offline()) return
  for (const c of llamaCandidates()) {
    if (found !== undefined) return
    const out = await new Promise<string | null>((res) => execFile(c, ['--version'], { timeout: 10_000 }, (e, so, se) => res(e ? null : `${so}\n${se}`)))
    if (out !== null) { found ??= { path: c, version: /version:\s*(\d+)/i.exec(out)?.[1] ?? '' }; return }
  }
}
/** Test hook: forget the cached lookup (undefined), force "no llama-server" (null, never re-probed), or pin a binary. */
export const setLlamaPath = (v: string | null | undefined): void => { found = typeof v === 'string' ? { path: v, version: '' } : v; missAt = v === null ? Infinity : 0 }

export type LlamaState = 'off' | 'starting' | 'downloading' | 'ready' | 'failed'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const live = new Set<ChildProcess>()
process.on('exit', () => { for (const c of live) try { c.kill('SIGKILL') } catch { /* gone */ } })

/** A free loopback port: scanned upward from BOATHOUSE_LLAMA_PORT_BASE when set, else any. */
export async function freePort(): Promise<number> {
  const base = Number(process.env.BOATHOUSE_LLAMA_PORT_BASE) || 0
  for (let p = base; p < base + 100 || p === base; p++) {
    const got = await new Promise<number>((res) => {
      const s = net.createServer()
      s.once('error', () => res(0))
      s.listen(p, '127.0.0.1', () => { const a = (s.address() as net.AddressInfo).port; s.close(() => res(a)) })
    })
    if (got) return got
  }
  throw new Error('no free port for llama-server')
}

/** Other servers reuse the lifecycle (whisper-server): their binary, fixed args after the port, ready URL and name. */
export interface ServerOpts { name: string; bin: () => string | null; fixed?: (port: number) => string[]; health?: string; missing?: string }
/** One llama-server child, started lazily and shared by every caller. */
export class LlamaServer {
  error?: string
  private st: LlamaState = 'off'
  private p?: Promise<{ port: number }>
  private child?: ChildProcess
  private tail: string[] = []
  private crashes: number[] = []
  private stopping = false
  private idle?: NodeJS.Timeout
  /** Stop after this long without an ensure(); the next ensure() starts it again. */
  idleMs = 600_000
  /** `args` pick the model and mode (the rest of the command line is fixed). */
  constructor(private args: () => string[], private timeoutMs = 600_000, private o?: ServerOpts) {}
  state(): LlamaState { return this.st }

  /** Every request calls ensure() first, so that is the "last used" mark. ponytail: a single request longer than idleMs would be cut off; track in-flight calls if one ever runs that long. */
  private touch(): void {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => (this.st === 'ready' ? this.stop() : this.st === 'starting' || this.st === 'downloading' ? this.touch() : undefined), this.idleMs)
    this.idle.unref()
  }

  ensure(): Promise<{ port: number }> {
    this.touch()
    if (this.p) return this.p
    const bin = this.o ? this.o.bin() : llamaPath()
    if (!bin) return Promise.reject(new Error(this.o?.missing ?? noLlamaHint()))
    this.crashes = this.crashes.filter((t) => Date.now() - t < 3_600_000)
    if (this.crashes.length >= 3) { this.st = 'failed'; return Promise.reject(new Error(this.error ?? `${this.o?.name ?? 'llama-server'} keeps crashing`)) }
    this.p = this.start(bin).catch((e) => { if (e?.stopped) throw e; this.p = undefined; this.st = 'failed'; this.error = String(e?.message ?? e); throw e })
    return this.p
  }

  private async start(bin: string): Promise<{ port: number }> {
    const port = await freePort()
    this.st = 'starting'; this.error = undefined; this.tail = []; this.stopping = false
    const argv = [...(this.o?.fixed?.(port) ?? ['--host', '127.0.0.1', '--port', String(port), '-c', '2048', '-ub', '2048', '-b', '2048']), ...this.args()]
    const child = this.o ? spawn(bin, argv, { stdio: ['ignore', 'ignore', 'pipe'] }) : spawn('nice', ['-n', '10', bin, ...argv], { stdio: ['ignore', 'ignore', 'pipe'] }) // ponytail: others are on a latency path, so no nice
    this.child = child; live.add(child)
    let died: string | undefined
    child.stderr!.on('data', (d: Buffer) => {
      for (const l of String(d).split(/\r?\n|\r/)) if (l.trim()) { this.tail.push(l); if (/download/i.test(l) && this.st === 'starting') this.st = 'downloading' }
      if (this.tail.length > 50) this.tail.splice(0, this.tail.length - 50)
    })
    child.on('error', (e) => { died = e.message })
    child.on('exit', (code, sig) => {
      live.delete(child)
      if (this.child !== child) return
      this.child = undefined; this.p = undefined
      if (this.stopping) { this.st = 'off'; return }
      died = this.o ? `${this.o.name} exited [${code ?? sig}: ${this.why()}]` : /unknown model architecture/.test(this.tail.join("\n")) ? TOO_OLD : `${TOO_OLD} [exit ${code ?? sig}: ${this.why()}]`
      this.crashes.push(Date.now()); this.error = died
      this.st = this.crashes.length >= 3 ? 'failed' : 'off'
    })
    const end = Date.now() + this.timeoutMs
    while (Date.now() < end) {
      if (died) throw new Error(died)
      if (this.child !== child) throw Object.assign(new Error(`${this.o?.name ?? 'llama-server'} stopped`), { stopped: true })
      try { if ((await fetch(`http://127.0.0.1:${port}${this.o?.health ?? '/health'}`)).status === 200) { this.st = 'ready'; return { port } } } catch { /* not listening yet */ }
      await sleep(250)
    }
    this.stop()
    throw new Error(`${this.o?.name ?? 'llama-server'} did not become ready: ${this.why()}`)
  }

  private why = () => (this.tail.filter((l) => / E /.test(l)).slice(-3).concat(this.tail.slice(-2)).join(' | '))
  stop(): void {
    clearTimeout(this.idle)
    this.stopping = true
    const c = this.child
    this.child = undefined; this.p = undefined; this.st = 'off'
    if (c?.pid) try { process.kill(c.pid, 'SIGTERM') } catch { /* gone */ }
  }
}

// ---- the embedding model file: ours to download (sha256-checked, with progress) instead of llama-server's own -hf fetch ----
let modelsDir: string | undefined
/** Where the GGUF is kept (`${dataRoot}/models`). Unset (tests, eval): llama-server downloads it itself with -hf. */
export const setModelsDir = (dir: string | undefined): void => { modelsDir = dir }
const modelPath = (): string | undefined => (modelsDir ? path.join(modelsDir, MODEL_FILE.name) : undefined)
let dl: { received: number; total: number | null; p: Promise<void> } | undefined
let dlError: { msg: string; at: number } | undefined
const DL_RETRY_MS = 60_000
/** Bytes so far while the embedding model downloads. */
export const embedDownload = (): { received: number; total: number | null } | undefined => (dl ? { received: dl.received, total: dl.total } : undefined)
const needsModel = (): boolean => { const f = modelPath(); return !!f && !process.env.BOATHOUSE_LLAMA_MODEL && !fs.existsSync(f) }

/** Resolves once the model file is there (or none is managed). Starts the download if needed; a failed one is not retried for a minute. */
async function ensureModel(): Promise<void> {
  const f = modelPath()
  if (!needsModel() || !f) return
  if (!dl) {
    if (dlError && Date.now() - dlError.at < DL_RETRY_MS) throw new Error(dlError.msg)
    const d = { received: 0, total: null as number | null, p: Promise.resolve() }
    d.p = downloadFile({ url: MODEL_FILE.url, dest: f, sha256: MODEL_FILE.sha256, onProgress: (r, t) => { d.received = r; d.total = t } })
      .then(() => { dlError = undefined }, (e) => { dlError = { msg: `Downloading the search model failed: ${e?.message ?? e}`, at: Date.now() } })
      .finally(() => { dl = undefined })
    dl = d
  }
  await dl.p
  if (dlError) throw new Error(dlError.msg)
}
/** Managed GGUF only (not the BOATHOUSE_LLAMA_MODEL override): a file that fails its hash is set aside and the next start re-downloads it. */
export async function checkEmbedModel(): Promise<void> {
  const f = modelPath()
  if (!f || process.env.BOATHOUSE_LLAMA_MODEL || !fs.existsSync(f)) return
  await verifyPinned(f, MODEL_FILE.sha256, 'search model')
}

const modelArgs = () => (process.env.BOATHOUSE_LLAMA_MODEL ? ['-m', process.env.BOATHOUSE_LLAMA_MODEL] : modelPath() ? ['-m', modelPath()!] : ['-hf', MODEL.hf])
class EmbedServer extends LlamaServer {
  override state(): LlamaState { return dl ? 'downloading' : needsModel() && dlError && Date.now() - dlError.at < DL_RETRY_MS ? 'failed' : super.state() }
  override ensure(): Promise<{ port: number }> {
    if (!llamaPath() || (!needsModel() && super.state() === 'ready')) return super.ensure() // running (already checked at start) or no binary: the usual "needs llama-server" error, no 300 MB fetch
    return ensureModel().then(() => checkEmbedModel()).then(() => super.ensure(), (e) => { this.error = e.message; throw e })
  }
}
/** The shared embedding server. */
export const embedServer = new EmbedServer(() => ['--embeddings', ...modelArgs()])

async function post(port: number, path: string, body: unknown, signal?: AbortSignal): Promise<any> {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!res.ok) throw new Error(`llama-server ${path} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
  return res.json()
}

export class LlamaEmbedder implements Embedder {
  id = MODEL.id
  dims = DIMS
  minSim = 0.60 // EmbeddingGemma 2 @256: relevant top hits 0.70-0.80, unrelated queries top out at 0.62-0.67
  constructor(private server: { ensure(): Promise<{ port: number }>; state?(): LlamaState } = embedServer) {}
  ready(): boolean {
    if (!this.server.state || this.server.state() === 'ready') return true
    void this.server.ensure().catch(() => {}) // warm it for next time; never wait on it here
    return false
  }
  async embed(texts: string[], kind: 'query' | 'document', o?: { signal?: AbortSignal }): Promise<Float32Array[]> {
    const { port } = await this.server.ensure()
    const out: Float32Array[] = []
    for (let i = 0; i < texts.length; i += 16) {
      const input = texts.slice(i, i + 16).map((t) => (kind === 'query' ? QUERY_PREFIX + t : t))
      const j = await post(port, '/v1/embeddings', { model: 'x', input }, o?.signal)
      const data = (j.data ?? []) as { embedding: number[]; index?: number }[]
      if (data.length !== input.length) throw new Error(`llama-server returned ${data.length} embeddings for ${input.length} inputs`)
      for (const d of [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) out.push(truncateNormalize(d.embedding, this.dims))
    }
    return out
  }
}

/** Optional cross-encoder: only when BOATHOUSE_LLAMA_RERANKER names a GGUF file. */
export class LlamaReranker {
  private server = new LlamaServer(() => ['--reranking', '-m', process.env.BOATHOUSE_LLAMA_RERANKER!])
  get available(): boolean { return !!process.env.BOATHOUSE_LLAMA_RERANKER }
  async rerank(query: string, documents: string[]): Promise<number[]> {
    if (!this.available) throw new Error('no reranker model configured')
    const { port } = await this.server.ensure()
    const j = await post(port, '/v1/rerank', { query, documents })
    const scores = new Array<number>(documents.length).fill(0)
    for (const r of (j.results ?? []) as { index: number; relevance_score: number }[]) scores[r.index] = r.relevance_score
    return scores
  }
  stop(): void { this.server.stop() }
}

let reranker: LlamaReranker | undefined
/** Scores from the local reranker, or null when it is not configured or fails. Never throws for a missing model. */
export async function llamaRerank(query: string, documents: string[], signal?: AbortSignal): Promise<number[] | null> {
  signal?.throwIfAborted()
  if (!process.env.BOATHOUSE_LLAMA_RERANKER || documents.length < 2) return null
  try {
    reranker ??= new LlamaReranker()
    return await reranker.rerank(query, documents)
  } catch (e) {
    if (signal?.aborted) throw e
    return null
  }
}
