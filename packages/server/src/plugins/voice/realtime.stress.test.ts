/**
 * Overnight stress for the OpenAI Realtime voice relay.
 * Skipped unless BOATHOUSE_STRESS=1 (the default `pnpm test` timeout is 2 min).
 * Dials a local mock WebSocket, never api.openai.com. Duration crosses the
 * production 10 min idle timeout; STRESS_CAP_MS (default 3h) is a hard ceiling.
 * STRESS_LONG_MS overrides the sustained-session length.
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { performance } from 'node:perf_hooks'
import { test } from 'node:test'
import WebSocket, { WebSocketServer } from 'ws'
import { createBargeIn } from '../../../../desktop/src/renderer/src/lib/talk/bargein.js'
import { pcmToBase64 } from '../../../../desktop/src/renderer/src/lib/talk/pcm.js'
import { createRealtimeLink } from '../../../../desktop/src/renderer/src/lib/talk/realtime.js'
import { ensureToken } from '../../config.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { relay, realtimeUpgrades, type Sock } from './realtime.js'

const ON = process.env.BOATHOUSE_STRESS === '1'
const CAP_MS = Number(process.env.STRESS_CAP_MS ?? 3 * 60 * 60_000)
const LONG_MS = Math.min(Number(process.env.STRESS_LONG_MS ?? (10 * 60_000 + 20_000)), Math.max(1_000, CAP_MS - 60_000))
const FULL = LONG_MS >= 10 * 60_000
const MOCK_KEY = 'sk-stress-mock-not-a-real-key'
const METRICS = '/tmp/overnight-stress-metrics.json'
const OPEN = WebSocket.OPEN
const audioB64 = pcmToBase64(new Float32Array(1024))

type Reply = 'roundtrip' | 'hold' | 'cancel-wins'
const metrics: Record<string, unknown> = { mode: 'mock', openaiKey: 'unset', capMs: CAP_MS, longMs: LONG_MS, startedAt: new Date().toISOString(), tests: {} as Record<string, unknown> }
const t0 = Date.now()
const save = () => { metrics.elapsedMs = Date.now() - t0; writeFileSync(METRICS, JSON.stringify(metrics, null, 2)) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const gc = () => (globalThis as { gc?: () => void }).gc?.()

function cap() {
  if (Date.now() - t0 > CAP_MS) throw new Error(`stress cap exceeded after ${Date.now() - t0}ms`)
}
function pct(xs: number[], p: number): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!
}
function census() {
  gc()
  const handles = (process as NodeJS.Process & { _getActiveHandles?: () => { constructor?: { name?: string } }[] })._getActiveHandles?.() ?? []
  const by: Record<string, number> = {}
  for (const h of handles) {
    const n = h?.constructor?.name ?? '?'
    by[n] = (by[n] ?? 0) + 1
  }
  const m = process.memoryUsage()
  return { handles: handles.length, by, rss: m.rss, heapUsed: m.heapUsed }
}
async function waitFor(cond: () => boolean, ms: number, label: string) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timeout: ${label}`)
    await sleep(10)
  }
}

class Fake extends EventEmitter implements Sock {
  readyState = 1
  closed?: number
  terminated = false
  send(_d: string) {}
  close(code?: number) { this.closed ??= code ?? 1000; this.readyState = 3; this.emit('close') }
  ping() {}
  terminate() { this.terminated = true; this.close(1006) }
}

function startMock() {
  const ctrl = { reply: 'roundtrip' as Reply, latencyMs: 20, sessionUpdates: 0, frames: 0 }
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate: false })
  wss.on('connection', (ws) => {
    let timer: NodeJS.Timeout | undefined
    let started = false
    ws.on('message', (data) => {
      let m: { type?: string }
      try { m = JSON.parse(String(data)) } catch { return }
      if (m.type === 'input_audio_buffer.append') { ctrl.frames++; return }
      if (m.type === 'session.update') {
        ctrl.sessionUpdates++
        if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'session.updated' }))
        return
      }
      if (m.type === 'response.create') {
        const sendAudio = () => { if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'response.output_audio.delta', delta: audioB64 })) }
        const sendDone = () => { if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'response.done' })) }
        if (ctrl.reply === 'hold') {
          started = true
          sendAudio()
          timer = setTimeout(() => { timer = undefined; sendDone() }, 250)
          return
        }
        if (ctrl.reply === 'cancel-wins') {
          started = false
          timer = setTimeout(() => { started = true; timer = undefined; sendAudio(); sendDone() }, 400)
          return
        }
        timer = setTimeout(() => { sendAudio(); sendDone() }, ctrl.latencyMs)
        return
      }
      if (m.type === 'response.cancel') {
        if (timer) { clearTimeout(timer); timer = undefined }
        if (ctrl.reply === 'cancel-wins' && !started) {
          if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'error', error: { code: 'response_cancel_not_active', message: 'No active response' } }))
          return
        }
        started = false
        if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'response.done' }))
      }
    })
    ws.on('error', () => {})
  })
  return new Promise<{ url: string; ctrl: typeof ctrl; live: () => number; drop: (code?: number) => void; close: () => Promise<void> }>((resolve) => {
    wss.once('listening', () => {
      const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/`
      resolve({
        url, ctrl,
        live: () => [...wss.clients].filter((c) => c.readyState === OPEN || c.readyState === WebSocket.CONNECTING).length,
        drop: (code = 1011) => { for (const c of wss.clients) if (c.readyState === OPEN) c.close(code, 'drop') },
        close: () => new Promise((r) => { wss.close(() => r()); for (const c of wss.clients) c.terminate() }),
      })
    })
  })
}

async function startStack(reply: Reply = 'roundtrip') {
  cap()
  if (!process.env.OPENAI_API_KEY) process.env.OPENAI_API_KEY = MOCK_KEY
  const mock = await startMock()
  mock.ctrl.reply = reply
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const connects: WebSocket[] = []
  const routes = realtimeUpgrades(ctx, {
    connect: (_url, headers) => {
      assert.ok(headers.authorization?.startsWith('Bearer '))
      const u = new WebSocket(mock.url)
      u.on('error', () => {})
      connects.push(u)
      return u
    },
  })
  const srv = http.createServer()
  srv.on('upgrade', (req, socket, head) => routes[0]!.handle(req, socket, head))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as AddressInfo).port
  const token = ensureToken(ctx.cfg.dataRoot)
  return {
    port, token, mock, connects,
    async stop() {
      srv.closeAllConnections()
      await mock.close()
      await new Promise<void>((r) => srv.close(() => r()))
      await sleep(50)
      cleanup()
    },
  }
}

function openClient(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/voice/realtime?voice=alloy&silence=700`, [`bearer.${token}`])
  let wsErrors = 0
  const lat: number[] = []
  let pendingAt = 0, audio = 0, pings = 0
  const errors: string[] = []
  const handlers = new Set<(m: { type?: string }) => void>()
  let ready!: () => void
  const readyP = new Promise<void>((res, rej) => {
    ready = res
    ws.once('error', (e) => rej(e))
    ws.once('unexpected-response', (_q, r) => rej(new Error(`upgrade ${r.statusCode}`)))
  })
  ws.on('error', () => { wsErrors++ })
  ws.on('ping', () => { pings++ })
  ws.on('message', (data) => {
    const s = String(data)
    if (s.includes(MOCK_KEY)) throw new Error('mock key leaked to the client')
    let m: { type?: string; message?: string }
    try { m = JSON.parse(s) } catch { return }
    if (m.type === 'relay.ready') ready()
    if (m.type === 'response.output_audio.delta' || m.type === 'response.audio.delta') {
      audio++
      if (pendingAt) { lat.push(performance.now() - pendingAt); pendingAt = 0 }
    }
    if (m.type === 'relay.error') errors.push(String(m.message ?? ''))
    for (const h of handlers) h(m)
  })
  return {
    ws, ready: readyP, lat, errors,
    get audio() { return audio }, get pings() { return pings }, get wsErrors() { return wsErrors },
    speak() { if (ws.readyState !== OPEN) return; pendingAt = performance.now(); ws.send(JSON.stringify({ type: 'speak', text: 'Hello there.' })) },
    on: (h: (m: { type?: string }) => void) => { handlers.add(h); return () => handlers.delete(h) },
    append() { if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: audioB64 })) },
  }
}

async function connected(port: number, token: string) {
  const c = openClient(port, token)
  await c.ready
  return c
}
function closed(ws: WebSocket, ms = 2000) {
  if (ws.readyState === WebSocket.CLOSED) return Promise.resolve(1000)
  return new Promise<number>((res, rej) => {
    const t = setTimeout(() => rej(new Error('close timeout')), ms)
    ws.once('close', (code) => { clearTimeout(t); res(code) })
  })
}

if (!ON) {
  test('realtime overnight stress', { skip: 'set BOATHOUSE_STRESS=1' }, () => {})
} else {
  test('stress: dead clients are reaped and traffic holds the idle timer', async () => {
    const client = new Fake(), upstream = new Fake(), audits: unknown[] = []
    relay({ client, upstream, voice: 'alloy', silence: 700, allowSpeak: () => true, audit: (a) => audits.push(a), pingMs: 40, idleMs: 60_000 })
    await sleep(120)
    assert.equal(client.terminated, true)
    assert.equal(audits.length, 1)
    assert.ok(upstream.closed !== undefined)

    const client2 = new Fake(), upstream2 = new Fake()
    relay({ client: client2, upstream: upstream2, voice: 'alloy', silence: 700, allowSpeak: () => true, audit: () => {}, pingMs: 60_000, idleMs: 80 })
    const iv = setInterval(() => client2.emit('message', Buffer.from('{"type":"input_audio_buffer.append","audio":"QQ=="}'), false), 30)
    await sleep(200)
    clearInterval(iv)
    assert.equal(client2.closed, undefined)
    client2.close()
    const out = { reaped: true, idleHeld: true }
    ;(metrics.tests as Record<string, unknown>).reap = out
    save()
  })

  test('stress: upstream drop closes the client once', async () => {
    const stack = await startStack()
    const before = census()
    try {
      const c = await connected(stack.port, stack.token)
      assert.equal(stack.connects.length, 1)
      assert.equal(stack.mock.live(), 1)
      c.speak()
      await waitFor(() => c.audio > 0, 1000, 'audio before drop')
      stack.mock.drop()
      const code = await closed(c.ws)
      await waitFor(() => stack.mock.live() === 0, 1000, 'upstream closed')
      assert.equal(code, 1011)
      assert.ok(c.errors.length >= 1)
      assert.equal(stack.connects.length, 1)
      await sleep(50)
      const after = census()
      const row = { closeCode: code, errors: c.errors.length, connects: stack.connects.length, live: stack.mock.live(), handlesBefore: before.handles, handlesAfter: after.handles, latencyMs: c.lat }
      ;(metrics.tests as Record<string, unknown>).upstreamDrop = row
      assert.ok(after.handles <= before.handles + 4, `handles ${before.handles} -> ${after.handles}`)
    } finally { await stack.stop(); save() }
  })

  test('stress: client drop closes upstream and leaves no socket', async () => {
    const stack = await startStack()
    try {
      const c = await connected(stack.port, stack.token)
      c.ws.terminate()
      await waitFor(() => stack.mock.live() === 0, 1000, 'upstream after client terminate')
      assert.equal(stack.connects.length, 1)
      const c2 = await connected(stack.port, stack.token)
      c2.ws.close(1000, 'bye')
      await closed(c2.ws)
      await waitFor(() => stack.mock.live() === 0, 1000, 'upstream after client close')
      assert.equal(stack.connects.length, 2)
      ;(metrics.tests as Record<string, unknown>).clientDrop = { connects: 2, live: 0 }
    } finally { await stack.stop(); save() }
  })

  test('stress: reconnect after backoff recovers one session and does not duplicate upstreams', async () => {
    const stack = await startStack()
    const backoff = [1000, 2000, 4000, 8000]
    const slept: number[] = []
    const lat: number[] = []
    let maxLive = 0
    try {
      const a = await connected(stack.port, stack.token)
      const b = await connected(stack.port, stack.token)
      assert.equal(stack.mock.live(), 2)
      a.ws.close()
      await closed(a.ws)
      await waitFor(() => stack.mock.live() === 1, 1000, 'one session left')
      b.speak()
      await waitFor(() => b.audio > 0, 1000, 'survivor speak')
      b.ws.close()
      await closed(b.ws)
      await waitFor(() => stack.mock.live() === 0, 1000, 'both closed')

      for (const delay of backoff) {
        cap()
        const updates = stack.mock.ctrl.sessionUpdates
        const n = stack.connects.length
        const c = await connected(stack.port, stack.token)
        assert.equal(stack.connects.length, n + 1)
        assert.equal(stack.mock.live(), 1)
        assert.equal(stack.mock.ctrl.sessionUpdates, updates + 1)
        c.speak()
        await waitFor(() => c.lat.length > 0, 1000, 'recovered speak')
        lat.push(c.lat[0]!)
        maxLive = Math.max(maxLive, stack.mock.live())
        stack.mock.drop()
        assert.equal(await closed(c.ws), 1011)
        await waitFor(() => stack.mock.live() === 0, 1000, 'dropped before backoff')
        const connectsDuring = stack.connects.length
        const t = Date.now()
        await sleep(delay)
        slept.push(Date.now() - t)
        assert.equal(stack.connects.length, connectsDuring)
        assert.equal(stack.mock.live(), 0)
      }
      const row = { backoffMs: slept, latencyMs: lat.map((n) => Math.round(n)), maxLive, connects: stack.connects.length, sessionUpdates: stack.mock.ctrl.sessionUpdates }
      ;(metrics.tests as Record<string, unknown>).reconnect = row
      assert.ok(slept.every((s, i) => s >= backoff[i]! - 40))
      assert.equal(maxLive, 1)
    } finally { await stack.stop(); save() }
  })

  test('stress: rapid reconnects do not leak sockets', async () => {
    const stack = await startStack()
    const N = 40
    const before = census()
    try {
      for (let i = 0; i < N; i++) {
        cap()
        const n = stack.connects.length
        const c = await connected(stack.port, stack.token)
        assert.equal(stack.connects.length, n + 1)
        assert.equal(stack.mock.live(), 1)
        if (i % 2 === 0) c.ws.close()
        else c.ws.terminate()
        await waitFor(() => stack.mock.live() === 0, 1000, `live after ${i}`)
      }
      await sleep(100)
      const after = census()
      const row = { reconnects: N, connects: stack.connects.length, live: stack.mock.live(), before, after, sessionUpdates: stack.mock.ctrl.sessionUpdates }
      ;(metrics.tests as Record<string, unknown>).rapid = row
      assert.equal(stack.connects.length, N)
      assert.equal(stack.mock.ctrl.sessionUpdates, N)
      assert.equal(stack.mock.live(), 0)
      assert.ok(after.handles <= before.handles + 4, `handle leak ${before.handles} -> ${after.handles} ${JSON.stringify(after.by)}`)
    } finally { await stack.stop(); save() }
  })

  test('stress: barge-in cuts once across repeated playbacks', () => {
    let cuts = 0, ducks = 0
    const b = createBargeIn({ duck: () => { ducks++ }, restore: () => {}, cut: () => { cuts++ } })
    for (let n = 0; n < 200; n++) {
      b.playbackStarted()
      b.frame(0.01, 160)
      let cut = false
      for (let i = 0; i < 8 && !cut; i++) cut = b.frame(0.2, 64)
      assert.equal(cut, true)
    }
    assert.equal(cuts, 200)
    assert.equal(ducks, 200)
    ;(metrics.tests as Record<string, unknown>).bargeCut = { playbacks: 200, cuts, ducks }
    save()
  })

  test('stress: barge-in cancel under load plays the next reply', async () => {
    const held = await startStack('hold')
    const raced = { stuck: 0, played: 0 }
    try {
      const c = await connected(held.port, held.token)
      let audioN = 0, dones = 0
      const link = createRealtimeLink({
        send: (j) => { if (c.ws.readyState === OPEN) c.ws.send(JSON.stringify(j)) },
        onSpeechStart() {}, onPartial() {}, onFinal() {},
        onAudio(pcm) { if (pcm.length) audioN++ },
        onSpeakDone() {}, onError() {},
      })
      c.on((m) => { link.handle(m); if (m.type === 'response.done') dones++ })
      for (let i = 0; i < 40; i++) {
        const before = audioN
        const p = link.speak('line')
        await waitFor(() => audioN > before, 1000, `audio ${i}`)
        const d0 = dones
        link.cancel()
        await p
        await waitFor(() => dones > d0, 1000, `cancelled done ${i}`)
        const mid = audioN
        const next = link.speak('next')
        await Promise.race([next, sleep(800).then(() => Promise.reject(new Error(`next speak stuck at ${i}`)))])
        assert.ok(audioN > mid, `no audio after cancel at ${i}`)
      }
      c.ws.close()
      await closed(c.ws)
    } finally { await held.stop() }

    const stack = await startStack('cancel-wins')
    try {
      for (let i = 0; i < 8; i++) {
        cap()
        const c = await connected(stack.port, stack.token)
        let audioN = 0
        const link = createRealtimeLink({
          send: (j) => { if (c.ws.readyState === OPEN) c.ws.send(JSON.stringify(j)) },
          onSpeechStart() {}, onPartial() {}, onFinal() {},
          onAudio(pcm) { if (pcm.length) audioN++ },
          onSpeakDone() {}, onError() {},
        })
        c.on((m) => link.handle(m))
        const p = link.speak('line')
        link.cancel()
        await p
        const next = link.speak('next')
        const audioBefore = audioN
        try {
          await Promise.race([next, sleep(700).then(() => Promise.reject(new Error('stuck')))])
          if (audioN <= audioBefore) throw new Error('silent')
          raced.played++
        } catch {
          raced.stuck++
        }
        c.ws.close()
        await waitFor(() => stack.mock.live() === 0, 1000, 'race close')
      }
      ;(metrics.tests as Record<string, unknown>).barge = { heldCycles: 40, ...raced }
      assert.equal(raced.stuck, 0, `cancel-before-active stuck ${raced.stuck}/8, played ${raced.played}`)
    } finally { await stack.stop(); save() }
  })

  test('stress: sustained session stays open past the 10 minute idle timeout', { timeout: LONG_MS + 120_000 }, async () => {
    const stack = await startStack()
    const samples: unknown[] = []
    const before = census()
    let frames = 0
    let timer: NodeJS.Timeout | undefined
    let speakTimer: NodeJS.Timeout | undefined
    try {
      const c = await connected(stack.port, stack.token)
      const started = Date.now()
      samples.push({ t: 0, ...census(), live: stack.mock.live() })
      timer = setInterval(() => { c.append(); frames++ }, 64)
      speakTimer = setInterval(() => { if (c.ws.readyState === OPEN) c.speak() }, 5000)
      const step = 60_000
      for (let waited = 0; waited < LONG_MS; waited += step) {
        cap()
        await sleep(Math.min(step, LONG_MS - waited))
        const row = { t: Date.now() - started, ...census(), live: stack.mock.live(), audio: c.audio, pings: c.pings, frames }
        samples.push(row)
        console.log(`STRESS sustained ${Math.round(row.t / 1000)}s live=${row.live} speaks=${c.lat.length} pings=${c.pings} heap=${row.heapUsed}`)
        if (c.ws.readyState !== OPEN) break
      }
      const elapsed = Date.now() - started
      const misses = Math.max(0, Math.floor(elapsed / 5000) - 1 - c.lat.length)
      clearInterval(timer); clearInterval(speakTimer); timer = undefined; speakTimer = undefined
      await sleep(50)
      const open = c.ws.readyState === OPEN
      const code = open ? 0 : await closed(c.ws, 500)
      if (open) c.ws.close()
      if (open) await closed(c.ws)
      await waitFor(() => stack.mock.live() === 0, 1000, 'sustained upstream close')
      await sleep(100)
      const after = census()
      const first = samples[0] as { heapUsed: number }
      const last = samples.at(-1) as { heapUsed: number }
      const row = {
        elapsedMs: elapsed, openUntilEnd: open, closeCode: code, frames, speaks: c.lat.length, misses, pings: c.pings,
        errors: c.errors, latency: { n: c.lat.length, p50: Math.round(pct(c.lat, 50)), p95: Math.round(pct(c.lat, 95)), p99: Math.round(pct(c.lat, 99)), max: Math.round(pct(c.lat, 100)) },
        heapGrowth: last.heapUsed - first.heapUsed, handlesBefore: before.handles, handlesAfter: after.handles, before: before.by, after: after.by, samples,
      }
      ;(metrics.tests as Record<string, unknown>).sustained = row
      assert.equal(open, true, `session closed early code=${code} after ${elapsed}ms errors=${c.errors.join('|')}`)
      if (FULL) {
        assert.ok(elapsed >= 10 * 60_000, `did not reach the idle window (${elapsed}ms)`)
        assert.ok(c.pings >= 15, `pings ${c.pings}`)
        assert.ok(c.lat.length >= 100, `speaks ${c.lat.length}`)
      }
      assert.equal(c.errors.length, 0)
      assert.ok(misses <= 1, `missed speaks ${misses}`)
      assert.ok(row.latency.p99 < 2000, `p99 ${row.latency.p99}ms`)
      assert.ok(row.heapGrowth < 64 * 1024 * 1024, `heap grew ${row.heapGrowth}`)
      assert.ok(after.handles <= before.handles + 4, `handles ${before.handles} -> ${after.handles} ${JSON.stringify(after.by)}`)
      assert.equal(stack.mock.live(), 0)
    } finally {
      clearInterval(timer)
      clearInterval(speakTimer)
      await stack.stop()
      save()
    }
  })
}
