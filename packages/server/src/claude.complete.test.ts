import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HaltedError, withGuards, type ClaudeClient, type Completion, type CompletionRequest } from './claude.js'
import { FakeClaude, makeCtx } from './testutil.js'

const SOL = 'openai:gpt-6.1-sol'
const creq = (o: Partial<CompletionRequest> = {}): CompletionRequest => ({ model: SOL, prompt: 'const a = ', maxTokens: 16, source: 'inline-complete', ...o })

/** A client with a `complete` that counts calls and reports usage. */
class Completing extends FakeClaude {
  n = 0
  seen: CompletionRequest[] = []
  constructor(private fail = false, private billing: 'local' | 'subscription' | 'api_key' = 'api_key') { super([]) }
  canComplete = (m: string) => (m.startsWith('local:') ? ('fast' as const) : ('slow' as const))
  async complete(req: CompletionRequest): Promise<Completion> {
    this.n++
    this.seen.push(req)
    if (this.fail) throw new Error('boom')
    req.paid = { billing: this.billing }
    req.onUsage?.({ input: 1_000_000, output: 5, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
    return { text: '42', truncated: false }
  }
}
const rows = (ctx: ReturnType<typeof makeCtx>['ctx']) => ctx.db.prepare('SELECT source, model, billing, usd, input, output FROM usage_calls').all() as { source: string; model: string; billing: string; usd: number; input: number; output: number }[]
const guards = () => ({ usage: { record() {}, pause() {} } as any, settings: () => ({ halted: false }) as any })

test('the wrapper exposes complete and canComplete only when the inner client has them', () => {
  const bare = withGuards(new FakeClaude([]), guards())
  assert.equal(bare.complete, undefined)
  assert.equal(bare.canComplete, undefined)
  const full = withGuards(new Completing(), guards())
  assert.equal(typeof full.complete, 'function')
  assert.equal(full.canComplete!('local:x'), 'fast')
  assert.equal(full.canComplete!(SOL), 'slow')
})

test('ctx.claude.complete is reachable from a plugin context', async () => {
  const inner = new Completing()
  const { ctx, cleanup } = makeCtx(inner)
  try {
    assert.deepEqual(await ctx.claude.complete!(creq()), { text: '42', truncated: false })
    assert.equal(ctx.claude.canComplete!(SOL), 'slow')
    assert.equal(inner.n, 1)
  } finally { cleanup() }
})

test('halted: complete throws before the inner call', async () => {
  const inner = new Completing()
  const { ctx, cleanup } = makeCtx(inner)
  try {
    ctx.settings.setHalted(true)
    await assert.rejects(ctx.claude.complete!(creq()), HaltedError)
    assert.equal(inner.n, 0)
  } finally { cleanup() }
})

test('ledger: one usage_calls row with the request source; local billing is 0 usd; a failing call writes none', async () => {
  const inner = new Completing(false, 'local')
  const { ctx, cleanup } = makeCtx(inner)
  try {
    await ctx.claude.complete!(creq({ model: 'local:tiny' }))
    const r = rows(ctx)
    assert.equal(r.length, 1)
    assert.equal(r[0].source, 'inline-complete')
    assert.equal(r[0].billing, 'local')
    assert.equal(r[0].usd, 0)
    assert.equal(r[0].input, 1_000_000)
  } finally { cleanup() }
  const bad = makeCtx(new Completing(true))
  try {
    await assert.rejects(bad.ctx.claude.complete!(creq()), /boom/)
    assert.equal(rows(bad.ctx).length, 0)
  } finally { bad.cleanup() }
})
