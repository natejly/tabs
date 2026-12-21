import { Hono } from 'hono'
import type { ProviderInfo } from '@boathouse/protocol'
import type { Completion, CompletionRequest } from '../../../claude.js'
import type { Ctx } from '../../../ctx.js'
import { FakeClaude, makeCtx } from '../../../testutil.js'
import inlineComplete from '../index.js'
import { createEngine, mountRoutes, type Clock, type Engine } from '../route.js'

export type Mode = 'ok' | 'http500' | 'hang' | 'throw' | 'empty' | 'fenced' | 'echo' | 'refusal' | 'long'

/** A clock the test drives: `advance` runs the timers that fall due. */
export class TestClock implements Clock {
  t = 1_000_000
  private timers: { at: number; fn: () => void; live: boolean }[] = []
  now = (): number => this.t
  after(ms: number, fn: () => void): () => void {
    const x = { at: this.t + ms, fn, live: true }
    this.timers.push(x)
    return () => { x.live = false }
  }
  advance(ms: number): void {
    const end = this.t + ms
    for (;;) {
      const due = this.timers.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      due.live = false
      this.t = due.at
      due.fn()
    }
    this.t = end
  }
}

/** An in-process client with `complete` and `canComplete`: counts and records every request, and fails or misbehaves on demand. */
export class FakeComplete extends FakeClaude {
  n = 0
  seen: CompletionRequest[] = []
  mode: Mode = 'ok'
  text = 'world();'
  truncated = false
  strategy: string | undefined
  billing: 'local' | 'subscription' | 'api_key' = 'local'
  /** Per model: what `canComplete` answers. Models not listed answer `fast` for `local:` ids and `slow` otherwise. */
  speeds: Record<string, 'fast' | 'slow' | 'no'> = {}
  /** Called before the answer; a test makes it wait on its own clock. */
  gate?: (req: CompletionRequest) => Promise<void>
  constructor() { super([]) }
  canComplete = (m: string): 'fast' | 'slow' | 'no' => this.speeds[m] ?? (m.startsWith('local:') ? 'fast' : 'slow')
  async complete(req: CompletionRequest): Promise<Completion> {
    this.n++
    this.seen.push(req)
    if (this.gate) await this.gate(req)
    if (this.mode === 'hang') await new Promise<never>((_, rej) => { req.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))) })
    if (this.mode === 'http500') throw Object.assign(new Error('500'), { status: 500 })
    if (this.mode === 'throw') throw new Error('boom')
    req.paid = { billing: this.billing }
    req.onUsage?.({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
    const text = this.mode === 'empty' ? '' : this.mode === 'fenced' ? '```ts\nworld();\n```' : this.mode === 'echo' ? (req.suffix ?? '') : this.mode === 'refusal' ? "I'm sorry, I can't help with that." : this.mode === 'long' ? 'x'.repeat(500) : this.text
    return { text, truncated: this.truncated, ...(this.strategy ? { strategy: this.strategy } : {}) } as Completion
  }
}

export const LOCAL_ROW = { id: 'local:tiny', label: 'Tiny', pays: 'local' as const }
export const HOSTED_ROW = { id: 'openai:hosted-1', label: 'Hosted one' }

/** Two connected providers by default: one on this computer, one hosted. */
export const providersOf = (o: { local?: boolean; hosted?: boolean } = {}): ProviderInfo[] => [
  ...(o.local === false ? [] : [{ id: 'local', name: 'Local', connected: true, source: null, models: [LOCAL_ROW] } as ProviderInfo]),
  ...(o.hosted === false ? [] : [{ id: 'openai', name: 'Hosted', connected: true, source: null, models: [HOSTED_ROW] } as ProviderInfo]),
]

export const body = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ streamId: 's1', surface: 'editor', mode: 'line', prefix: 'hello(', suffix: '', maxLines: 2, ...o })

export interface Rig {
  ctx: Ctx
  fake: FakeComplete
  clock: TestClock
  engine: Engine
  app: Hono
  /** POST a JSON body as `kind` (default owner). */
  post(path: string, b: unknown, kind?: string, via?: string): Promise<Response>
  get(path: string, kind?: string): Promise<Response>
  set(patch: Record<string, unknown>): void
  rows(): { source: string; model: string; usd: number }[]
  cleanup(): void
}

export function rig(o: { providers?: ProviderInfo[] } = {}): Rig {
  const fake = new FakeComplete()
  const { ctx, cleanup } = makeCtx(fake, undefined, [inlineComplete])
  const stop = inlineComplete.start!(ctx) // the silent budget source, as at boot
  const clock = new TestClock()
  const providers = o.providers ?? providersOf()
  const engine = createEngine(ctx, { providers: async () => providers, clock })
  const app = new Hono()
  app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: c.req.header('x-kind') ?? 'owner', ...(c.req.header('x-via') ? { via: c.req.header('x-via') } : {}) }); await next() })
  mountRoutes(app, ctx, engine)
  const req = (path: string, init: RequestInit & { kind?: string; via?: string }): Promise<Response> => Promise.resolve(app.request(path, { ...init, headers: { 'content-type': 'application/json', ...(init.kind ? { 'x-kind': init.kind } : {}), ...(init.via ? { 'x-via': init.via } : {}) } }))
  return {
    ctx, fake, clock, engine, app,
    post: (path, b, kind, via) => req(path, { method: 'POST', body: JSON.stringify(b), kind, via }),
    get: (path, kind) => req(path, { method: 'GET', kind }),
    set: (patch) => void ctx.settings.put({ plugins: { 'inline-complete': patch } } as never, 'owner'),
    rows: () => ctx.db.prepare('SELECT source, model, usd FROM usage_calls').all() as { source: string; model: string; usd: number }[],
    cleanup: () => { stop(); cleanup() },
  }
}
