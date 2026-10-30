import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const serverDir = fileURLToPath(new URL('../..', import.meta.url))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const freePort = (): Promise<number> =>
  new Promise((res, rej) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }).on('error', rej)
  })

export interface ChaosOpts { fakeScript?: string; env?: Record<string, string> }
export interface SseEvent { event: string; data: any }

/** An isolated server child (own temp data root + port, fake provider). Never touches the owner's data or port. */
export class ChaosServer {
  root = mkdtempSync(join(tmpdir(), 'boathouse-chaos-'))
  port = 0
  token = ''
  /** Tail of the child's stdout+stderr, for debugging a failure. */
  log = ''
  private child?: ChildProcess
  constructor(private opts: ChaosOpts = {}) {}

  get url(): string { return `http://127.0.0.1:${this.port}` }
  get pid(): number | undefined { return this.child?.pid }

  async start(): Promise<void> {
    this.port ||= await freePort()
    const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
      cwd: serverDir, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, PORT: String(this.port), BOATHOUSE_DATA_ROOT: join(this.root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1',
        BOATHOUSE_SSE_HEARTBEAT_MS: '500', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake', BOATHOUSE_NO_DAEMON: '1',
        ...(this.opts.fakeScript ? { BOATHOUSE_FAKE_SCRIPT: this.opts.fakeScript } : {}), ...this.opts.env,
      },
    })
    this.child = child
    const grab = (b: Buffer) => { this.log = (this.log + b).slice(-20_000) }
    child.stdout!.on('data', grab); child.stderr!.on('data', grab)
    for (let i = 0; ; i++) {
      if (child.exitCode !== null) throw new Error(`server exited early:\n${this.log}`)
      if (i > 120) throw new Error(`server did not start:\n${this.log}`)
      try { if ((await fetch(`${this.url}/health`)).ok) break } catch { /* not yet */ }
      await sleep(250)
    }
    this.token = (JSON.parse(readFileSync(join(this.root, 'data', 'server.json'), 'utf8')) as { token: string }).token
  }

  async api<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const r = await fetch(this.url + path, {
      method, headers: { Authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await r.text()
    let parsed: unknown = text
    try { parsed = JSON.parse(text) } catch { /* not json */ }
    return { status: r.status, body: parsed as T }
  }

  /** Signal the child and wait for it to exit (SIGKILL after 10s if it ignores a gentler signal). */
  async kill(signal: NodeJS.Signals = 'SIGKILL'): Promise<void> {
    const c = this.child
    if (!c || c.exitCode !== null || c.signalCode !== null) return
    const exited = new Promise<void>((r) => c.once('exit', () => r()))
    c.kill(signal)
    await Promise.race([exited, sleep(10_000).then(() => { c.kill('SIGKILL'); return exited })])
  }

  /** Kill (if alive) and start again on the same data root and port. */
  async restart(signal: NodeJS.Signals = 'SIGKILL'): Promise<void> { await this.kill(signal); await this.start() }

  async cleanup(): Promise<void> {
    await this.kill()
    rmSync(this.root, { recursive: true, force: true })
  }

  /** Read /events until `stop` returns true or `ms` passes; resolves with everything seen. */
  events(q: { agentId?: string; since?: number }, stop: (ev: SseEvent, all: SseEvent[]) => boolean, ms = 15_000): Promise<SseEvent[]> {
    return readSse(`${this.url}/events?${new URLSearchParams({ ...(q.agentId ? { agentId: q.agentId } : {}), since: String(q.since ?? 0) })}`, this.token, stop, ms)
  }
}

/** Minimal fetch-based SSE reader; aborts itself on stop or timeout. */
export async function readSse(url: string, token: string, stop: (ev: SseEvent, all: SseEvent[]) => boolean, ms = 15_000): Promise<SseEvent[]> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), ms)
  const all: SseEvent[] = []
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, signal: ac.signal })
    const dec = new TextDecoder()
    let buf = ''
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2)
        let event = 'message'; const data: string[] = []
        for (const l of block.split('\n')) {
          if (l.startsWith('event:')) event = l.slice(6).trim()
          else if (l.startsWith('data:')) data.push(l.slice(5).trim())
        }
        let d: unknown = data.join('\n')
        try { d = JSON.parse(d as string) } catch { /* keep text */ }
        const ev = { event, data: d }
        all.push(ev)
        if (stop(ev, all)) return all
      }
    }
  } catch (e) {
    if (!ac.signal.aborted) throw e
  } finally { clearTimeout(timer); ac.abort() }
  return all
}

/** Poll `fn` until it returns something truthy. */
export async function waitUntil<T>(fn: () => Promise<T | undefined | false> | T | undefined | false, ms = 15_000, what = 'condition'): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v as T
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}
