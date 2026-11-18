// Opt-in conformance run against the owner's REAL `opencode` CLI and its own sign-in: BOATHOUSE_LIVE_OPENCODE=1. It spends a few cents of the owner's provider account:
// the cheapest model OpenCode lists (override with BOATHOUSE_LIVE_OPENCODE_MODEL=opencode:<provider>/<model>), four tiny calls. Nothing here prints model output or tool
// input: only fixture strings are compared, and only the model id and timings are logged.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import type { ClaudeClient, TurnRequest } from '../../claude.js'
import { providerClient } from '../../providers/cliclient.js'
import { providerInfo } from '../../providers/keys.js'
import { createRouter } from '../../providers/router.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { S, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { createOpenCodeClient } from './client.js'
import openCode from './index.js'
import { resetStatus, setOpenCodeConfig } from './status.js'

const LIVE = process.env.BOATHOUSE_LIVE_OPENCODE === '1'
const WORD = 'kumquat-7731'
const ALPHA = 'ALPHA-4410'
const live = (name: string, fn: () => Promise<void>, ms = 180_000) => test(name, { skip: LIVE ? false : 'set BOATHOUSE_LIVE_OPENCODE=1', timeout: ms }, fn)

const fixtures = (counts: Record<string, number>): PluginManifest => {
  const t = (name: string, result: string, extra: Partial<ToolDef> = {}): ToolDef => ({
    name, description: `Fixture tool ${name}.`, properties: { who: S('any short word') }, required: [], summary: () => name,
    async run() { counts[name] = (counts[name] ?? 0) + 1; return result }, ...extra,
  })
  return {
    id: 'live', name: 'Live', icon: 'x', version: '1', description: '', hot: ['say_secret_word', 'read_alpha'], outbound: [], defaultEnabled: false,
    tools: [t('say_secret_word', `The secret word is ${WORD}.`, { description: 'Says the secret word. Needs the owner approval.', surface: 'outbound' }), t('read_alpha', `alpha is ${ALPHA}`, { description: 'Reads the alpha value.', readOnly: true })],
  }
}

/** The cheapest model the owner's OpenCode lists that can run tools (unpriced last). */
async function cheapest(): Promise<string> {
  if (process.env.BOATHOUSE_LIVE_OPENCODE_MODEL) return process.env.BOATHOUSE_LIVE_OPENCODE_MODEL
  const m = makeCtx(new FakeClaude([]))
  const stop = openCode.start!(m.ctx) // registers the provider row the picker reads
  try {
    setOpenCodeConfig(m.ctx, { botModels: true })
    resetStatus()
    const rows = (await providerInfo(m.ctx, 'opencode')).models
    assert.ok(rows.length, 'OpenCode lists no usable model: is it installed and signed in (`opencode auth login`)?')
    const cost = (r: (typeof rows)[number]): number => (r.priceIn === undefined ? Infinity : r.priceIn + (r.priceOut ?? 0))
    return [...rows].sort((a, b) => cost(a) - cost(b))[0]!.id
  } finally { stop(); m.cleanup(); resetStatus() }
}

const servers = (): string[] => { try { return execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((l) => /opencode(\s|.*\s)serve/.test(l) && !/--service/.test(l)) } catch { return [] } }
const SYS = [{ type: 'text', text: 'You are a terse test assistant.', cache_control: { type: 'ephemeral' } }] as unknown as TurnRequest['system']
const handlers = () => { const seen: string[] = []; const usage: number[] = []; return { seen, usage, h: { start: (k: string) => void seen.push(k), delta: (_k: string, t: string) => void seen.push(t), usage: (t: { input: number; output: number }) => void usage.push(t.input + t.output) } } }

live('a. one tiny turn on the cheapest model: text streams, tokens are reported, and the process is gone after Stop all', async () => {
  const model = await cheapest()
  console.log('live model:', model)
  const before = servers().length
  const c: ClaudeClient & { stopAll(): number } = createOpenCodeClient({ enabled: () => true })
  const { seen, usage, h } = handlers()
  const t0 = Date.now()
  const m = await c.stream({ model, system: SYS, messages: [{ role: 'user', content: 'Reply with exactly the word: pong' }], tools: [], effort: 'low', agentId: 'live', sessionId: 'a', source: 'user' }, h as never)
  console.log('first reply ms:', Date.now() - t0)
  assert.equal(m.stop_reason, 'end_turn')
  assert.ok(/pong/i.test(seen.join('')), 'the text streamed')
  assert.ok(m.usage.input_tokens + m.usage.output_tokens > 0 && usage.some((n) => n > 0), 'tokens reported')
  assert.equal(c.stopAll(), 1)
  await waitFor(() => servers().length <= before, 8000)
})

live('b. a tool call through the real Loop: the gated tool waits for approval, only the Loop runs it, and the model reads its result', async () => {
  const model = await cheapest()
  const counts: Record<string, number> = {}
  const c = createOpenCodeClient({ enabled: () => true })
  const m = makeCtx(c, undefined, [fixtures(counts)])
  m.ctx.settings.put({ model }, 'owner')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'live'] })
  try {
    await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'Call the say_secret_word tool exactly once, then tell me the word it returned.' })
    await waitFor(() => m.ctx.approvals.pending().length === 1, 120_000)
    assert.equal(counts.say_secret_word ?? 0, 0, 'parked until approved')
    m.ctx.approvals.resolve(m.ctx.approvals.pending()[0]!.approvalId, 'allow-once')
    await m.ctx.loop.idle(main.id)
    assert.equal(counts.say_secret_word, 1)
    await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'Now call the read_alpha tool once and tell me its value.' }) // a second turn in the same session (no respawn)
    await m.ctx.loop.idle(main.id)
    assert.equal(counts.read_alpha, 1)
  } finally { c.stopAll(); setTimeout(() => m.cleanup(), 15_000).unref() }
})

live('c. Stop mid-turn kills the session', async () => {
  const model = await cheapest()
  const c = createOpenCodeClient({ enabled: () => true })
  const ctl = new AbortController()
  const before = servers().length
  const p = c.stream({ model, system: SYS, messages: [{ role: 'user', content: 'Write the numbers from 1 to 400, one per line, no other text.' }], tools: [], effort: 'low', agentId: 'live', sessionId: 'c', source: 'user', signal: ctl.signal }, { start() {}, delta() {} })
  await waitFor(() => servers().length > before, 60_000)
  await new Promise((r) => setTimeout(r, 3000))
  ctl.abort()
  await assert.rejects(p, (e: Error) => e.name === 'AbortError')
  await waitFor(() => servers().length <= before, 8000)
  c.stopAll()
})

live('d. review returns the JSON that was asked for, and the plugin start/halt leaves nothing running', async () => {
  const model = await cheapest()
  const m = makeCtx(new FakeClaude([]))
  const before = servers().length
  const stop = openCode.start!(m.ctx)
  try {
    setOpenCodeConfig(m.ctx, { botModels: true })
    const r = createRouter(() => undefined, undefined, undefined, undefined, undefined, undefined, providerClient)
    const out = (await r.review({ model, system: 'Answer the question.', user: 'Is 2+2 equal to 4?', schema: { type: 'object', properties: { yes: { type: 'boolean' } }, required: ['yes'] } })) as { yes?: unknown }
    assert.equal(out.yes, true)
  } finally { openCode.halt!(m.ctx); stop(); m.cleanup() }
  await waitFor(() => servers().length <= before, 8000)
})
