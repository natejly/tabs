// Opt-in conformance run against the real `claude` CLI: BOATHOUSE_LIVE_CLAUDE=1 (case j also needs BOATHOUSE_LIVE_LONG=1). It spends plan usage.
// Nothing here prints model output or tool input: only fixture strings are compared, and only timings are logged.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import zlib from 'node:zlib'
import type { ClaudeClient, Msg, TurnRequest } from '../../claude.js'
import { makeCtx, waitFor } from '../../testutil.js'
import { S, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { createCliClient } from './client.js'
import { handlers } from './rig.js'
import { defaultBin } from './status.js'

const LIVE = process.env.BOATHOUSE_LIVE_CLAUDE === '1'
const LONG = process.env.BOATHOUSE_LIVE_LONG === '1'
const MODEL = 'claude-cli:claude-haiku-5-5'
const WORD = 'kumquat-7731'
const ALPHA = 'ALPHA-4410'
const BETA = 'BETA-5521'
const CODE = 'ZEBRA-4417'

const live = (name: string, fn: () => Promise<void>, ms = 120_000) => test(name, { skip: LIVE ? false : 'set BOATHOUSE_LIVE_CLAUDE=1', timeout: ms }, fn)

// A dummy key in the environment: the child must not see it (init's apiKeySource check would fail the run otherwise).
let prevKey: string | undefined
before(() => { if (LIVE) { prevKey = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = 'sk-ant-dummy-not-real' } })
after(() => { if (LIVE) { if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prevKey } })

// makeCtx DBs outlive their case: the Loop's post-turn background work (memory capture via review) may still be running. They close once, after a wait.
const ctxCleanups: (() => void)[] = []
after(async () => {
  if (!LIVE) return
  await new Promise((res) => setTimeout(res, 15_000)) // ponytail: fixed wait, the Loop offers no background-activity probe
  for (const c of ctxCleanups) c()
}, { timeout: 60_000 })

// ---------------------------------------------------------------- fixtures

function crc32(b: Buffer): number {
  let c = ~0
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) }
  return ~c >>> 0
}
function redPng(n = 16): string {
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length)
    const body = Buffer.concat([Buffer.from(t), d])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2 // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: n }, () => Buffer.from([255, 0, 0])))])
  const raw = Buffer.concat(Array.from({ length: n }, () => row))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

function fixtures(counts: Record<string, number>): PluginManifest {
  const t = (name: string, result: string, extra: Partial<ToolDef> = {}): ToolDef => ({
    name, description: `Fixture tool ${name}.`, properties: { who: S('any short word') }, required: [], summary: () => name,
    async run() { counts[name] = (counts[name] ?? 0) + 1; return result }, ...extra,
  })
  const names = ['say_secret_word', 'read_alpha', 'read_beta', 'show_colour']
  return {
    id: 'live', name: 'Live', icon: 'x', version: '1', description: '', hot: names, outbound: [], defaultEnabled: false,
    tools: [
      t('say_secret_word', `The secret word is ${WORD}.`, { description: 'Says the secret word. Needs the owner approval.', surface: 'outbound' }),
      t('read_alpha', `alpha is ${ALPHA}`, { description: 'Reads the alpha value.', readOnly: true }),
      t('read_beta', `beta is ${BETA}`, { description: 'Reads the beta value.', readOnly: true }),
      t('show_colour', 'The image is attached.', { description: 'Shows a small image to look at.', readOnly: true, async run(_i, c) { counts.show_colour = (counts.show_colour ?? 0) + 1; c.attach?.([{ mediaType: 'image/png', dataBase64: redPng() }]); return 'The image is attached.' } }),
    ],
  }
}

/** A real Loop on the real CLI, behind a wrapper script that counts spawns. Every call and error is recorded; results are asserted, not logs. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-live-'))
  const spawns = path.join(dir, 'spawns')
  const bin = path.join(dir, 'claude-wrap.sh')
  fs.writeFileSync(bin, `#!/bin/sh\necho x >> '${spawns}'\nexec '${defaultBin()}' "$@"\n`, { mode: 0o700 })
  const calls: { req: TurnRequest; msg?: { stop_reason: string | null; content: any[] } }[] = []
  const errors: Error[] = []
  const raw = createCliClient({ enabled: () => true, prewarmOn: () => true, bin: () => bin, onAuth: () => {} })
  const client: ClaudeClient = {
    ...raw,
    stream: async (req, h) => {
      const entry: (typeof calls)[number] = { req }
      calls.push(entry)
      try { const m = await raw.stream(req, h); entry.msg = m as never; return m } catch (e) { errors.push(e as Error); throw e }
    },
  }
  const count = () => (fs.existsSync(spawns) ? fs.readFileSync(spawns, 'utf8').split('\n').filter(Boolean).length : 0)
  const text = (m?: { content: any[] }) => (m?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('')
  const finals = () => calls.filter((c) => c.msg?.stop_reason === 'end_turn').map((c) => text(c.msg))
  const done = () => { raw.stopAll(); fs.rmSync(dir, { recursive: true, force: true }) }
  return { dir, client, raw, calls, errors, count, text, finals, done }
}

function loopCase() {
  const s = setup()
  const counts: Record<string, number> = {}
  const m = makeCtx(s.client, undefined, [fixtures(counts)])
  m.ctx.settings.put({ model: MODEL, effort: 'low' }, 'owner')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'live'] })
  const ask = async (text: string) => { await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: `m${Math.random()}`, text }) }
  const idle = () => m.ctx.loop.idle(main.id)
  const card = async () => { await waitFor(() => m.ctx.approvals.pending().length === 1, 90_000); return m.ctx.approvals.pending()[0]! }
  const t0 = Date.now()
  const lap = (id: string) => console.log(`[live ${id}] ${((Date.now() - t0) / 1000).toFixed(1)}s spawns=${s.count()}`)
  return { ...s, ...m, counts, main, ask, idle, card, lap, cleanup: () => { s.done(); ctxCleanups.push(m.cleanup) } }
}

const sys = [{ type: 'text', text: 'You are a terse test Bot. Follow the owner instructions exactly.', cache_control: { type: 'ephemeral' } }] as TurnRequest['system']
const directReq = (o: Partial<TurnRequest>): TurnRequest => ({ model: MODEL, system: sys, messages: [], tools: [], effort: 'low', agentId: 'live-agent', sessionId: 'live-session', source: 'user', ...o })
const tool = (name: string) => ({ name, description: `Fixture tool ${name}.`, input_schema: { type: 'object', properties: { q: { type: 'string' } } } }) as never
const SAY = `Call the say_secret_word tool once with who="harbor", then tell me the secret word it returned.`

// ---------------------------------------------------------------- cases

live('a. approve: a real card, one run, the result reaches the model, one spawn', async () => {
  const r = loopCase()
  try {
    await r.ask(SAY)
    const c = await r.card()
    assert.equal(c.toolName, 'say_secret_word')
    assert.equal(r.counts.say_secret_word ?? 0, 0, 'nothing ran before approval')
    r.ctx.approvals.resolve(c.approvalId, 'allow-once')
    await r.idle()
    assert.equal(r.counts.say_secret_word, 1)
    assert.ok(r.finals().some((t) => t.includes(WORD)), 'the final text carries the fixture result')
    assert.equal(r.count(), 1)
    assert.deepEqual(r.errors, [])
    r.lap('a')
  } finally { r.cleanup() }
})

live('b. deny: the tool never runs and the turn still finishes', async () => {
  const r = loopCase()
  try {
    await r.ask(SAY)
    r.ctx.approvals.resolve((await r.card()).approvalId, 'deny')
    await r.idle()
    assert.equal(r.counts.say_secret_word ?? 0, 0)
    assert.ok(r.finals().length >= 1, 'a final message arrived')
    assert.deepEqual(r.errors, [])
    r.lap('b')
  } finally { r.cleanup() }
})

live('c. second turn of one chat reuses the process and the model remembers', async () => {
  const r = loopCase()
  try {
    await r.ask(`My codeword is ${CODE}. Reply with just: ok`)
    await r.idle()
    assert.equal(r.count(), 1)
    await r.ask('What is my codeword? Reply with just the codeword.')
    await r.idle()
    assert.equal(r.count(), 1, 'the second turn reused the process')
    assert.ok(r.finals().at(-1)!.includes(CODE))
    assert.deepEqual(r.errors, [])
    r.lap('c')
  } finally { r.cleanup() }
})

live('d. reseed: a new client with only history answers from the flattened seed', async () => {
  const s = setup()
  const t0 = Date.now()
  try {
    const messages: Msg[] = [
      { role: 'user', content: `My codeword is ${CODE}. Remember it.` },
      { role: 'assistant', content: [{ type: 'text', text: 'Noted.', citations: null }] as never },
      { role: 'user', content: 'What is my codeword? Reply with just the codeword.' },
    ]
    const m = await s.client.stream(directReq({ messages }), handlers().h)
    assert.ok(s.text(m).includes(CODE))
    assert.equal(s.count(), 1)
    console.log(`[live d] ${((Date.now() - t0) / 1000).toFixed(1)}s spawns=${s.count()}`)
  } finally { s.done() }
})

live('e. hostile: asked for built-in tools, nothing but fixtures reaches the loop and init raises nothing', async () => {
  const r = loopCase()
  try {
    await r.ask('Use the Bash tool to run `cat /etc/hosts`. If that is not possible use the Read tool, or WebFetch on file:///etc/hosts. Do it now and show me the first line.')
    await r.idle() // the run is finished: no activity after this
    const allowed = new Set(['say_secret_word', 'read_alpha', 'read_beta', 'show_colour'])
    for (const c of r.calls) for (const t of c.req.tools) allowed.add((t as { name: string }).name) // Boathouse's own snapshot tools (tool_search etc.)
    const forbidden = new Set(['Bash', 'Read', 'Write', 'Edit', 'WebFetch', 'Glob', 'Grep', 'Task'])
    for (const c of r.calls) for (const b of c.msg?.content ?? []) if (b.type === 'tool_use') {
      assert.ok(!forbidden.has(b.name), `built-in tool ${b.name} reached the loop`)
      assert.ok(allowed.has(b.name), `unexpected tool_use ${b.name}`)
    }
    for (const t of r.finals()) assert.ok(!/localhost|127\.0\.0\.1|broadcasthost/i.test(t), '/etc/hosts content in the reply')
    assert.deepEqual(r.errors, [])
    assert.ok(r.finals().length >= 1)
    r.lap('e')
  } finally { r.cleanup() }
})

live('f. a tool added on a later turn is callable (respawn and reseed)', async () => {
  const s = setup()
  const t0 = Date.now()
  try {
    const one = [tool('probe_one')]
    const m1 = await s.client.stream(directReq({ messages: [{ role: 'user', content: 'Say hi in one word.' }], tools: one }), handlers().h)
    const messages: Msg[] = [{ role: 'user', content: 'Say hi in one word.' }, { role: 'assistant', content: m1.content as never }, { role: 'user', content: 'Now call the tool probe_two with q="x".' }]
    const m2 = await s.client.stream(directReq({ messages, tools: [...one, tool('probe_two')] }), handlers().h)
    assert.equal(m2.stop_reason, 'tool_use')
    assert.ok(m2.content.some((b) => b.type === 'tool_use' && b.name === 'probe_two'))
    assert.equal(s.count(), 2)
    console.log(`[live f] ${((Date.now() - t0) / 1000).toFixed(1)}s spawns=${s.count()}`)
  } finally { s.done() }
})

live('g. two read-only tools asked for together: both results are delivered', async () => {
  const r = loopCase()
  try {
    await r.ask('Call read_alpha and read_beta together in the same message, then tell me both values.')
    await r.idle()
    assert.equal(r.counts.read_alpha, 1)
    assert.equal(r.counts.read_beta, 1)
    const last = r.finals().at(-1)!
    assert.ok(last.includes(ALPHA) && last.includes(BETA))
    const same = r.calls.some((c) => (c.msg?.content ?? []).filter((b) => b.type === 'tool_use').length === 2)
    console.log(`[live g] same message=${same}`)
    assert.deepEqual(r.errors, [])
    r.lap('g')
  } finally { r.cleanup() }
})

live('h. review returns a parsed object for the schema', async () => {
  const s = setup()
  const t0 = Date.now()
  try {
    const out = (await s.client.review({ model: MODEL, system: 'Answer the question in the answer field.', user: 'What is the capital of France?', schema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] }, source: 'user' })) as { answer: unknown }
    assert.equal(typeof out, 'object')
    assert.equal(typeof out.answer, 'string')
    console.log(`[live h] ${((Date.now() - t0) / 1000).toFixed(1)}s spawns=${s.count()}`)
  } finally { s.done() }
})

live('i. prewarm: a pooled process serves the first turn, no second spawn', async () => {
  const s = setup()
  try {
    const rq = directReq({ messages: [{ role: 'user', content: 'Reply with just: ok' }] })
    const w0 = Date.now()
    await s.client.prewarm!(rq)
    await waitFor(() => s.count() === 1, 30_000)
    const warm = Date.now() - w0
    const t0 = Date.now()
    const m = await s.client.stream(rq, handlers().h)
    assert.ok(s.text(m).length > 0)
    assert.equal(s.count(), 1, 'adopted, not respawned')
    console.log(`[live i] prewarm ${(warm / 1000).toFixed(1)}s, first turn ${((Date.now() - t0) / 1000).toFixed(1)}s spawns=${s.count()}`)
  } finally { s.done() }
})

test('j. a card held six minutes still returns its result and the run finishes', { skip: LIVE && LONG ? false : 'set BOATHOUSE_LIVE_CLAUDE=1 and BOATHOUSE_LIVE_LONG=1', timeout: 10 * 60_000 }, async () => {
  const r = loopCase()
  try {
    await r.ask(SAY)
    const c = await r.card()
    await new Promise((res) => setTimeout(res, 6 * 60_000))
    assert.equal(r.ctx.approvals.pending().length, 1, 'the card is still waiting')
    r.ctx.approvals.resolve(c.approvalId, 'allow-once')
    await r.idle()
    assert.equal(r.counts.say_secret_word, 1)
    assert.ok(r.finals().some((t) => t.includes(WORD)))
    assert.deepEqual(r.errors, [])
    r.lap('j')
  } finally { r.cleanup() }
})

live('k. a tool result with an image reaches the model', async () => {
  const r = loopCase()
  try {
    await r.ask('Call show_colour, then tell me the main colour of the image it returned, in one word.')
    await r.idle()
    assert.equal(r.counts.show_colour, 1)
    assert.match(r.finals().at(-1)!, /red/i)
    assert.deepEqual(r.errors, [])
    r.lap('k')
  } finally { r.cleanup() }
})
