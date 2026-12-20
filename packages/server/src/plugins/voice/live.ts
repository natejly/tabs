import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import WebSocket, { WebSocketServer } from 'ws'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { makeAuthenticate, trackSession } from '../../auth.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import { log } from '../../log.js'
import { errMsg } from '../../util.js'
import { getOpenAiKey } from '../transcription/key.js'
import { recordStt } from '../transcription/transcriber.js'

/**
 * Live call transcription: the renderer streams 16 kHz mono PCM16 for the current utterance over
 * `/api/voice/live/ws`; this bridges it to an OpenAI Realtime transcription session with gpt-live-transcribe.
 * The renderer's own VAD still decides end of turn and sends `commit`; the model has no server VAD.
 * Any failure is reported as `{type:'error'}` and the renderer falls back to the file path (gpt-transcribe).
 */
export const LIVE_MODEL = 'gpt-live-transcribe'
export const LIVE_DELAY = 'low'
export const UPSTREAM_URL = 'wss://api.openai.com/v1/realtime?intent=transcription'
const WS_PATH = /^\/api\/voice\/live\/ws$/
const PROMPT_MAX = 800

/** Keywords must be single-line literals without `<` or `>` or the whole session update is rejected. */
export const cleanKeywords = (ks: (string | undefined)[]): string[] =>
  [...new Set(ks.map((k) => (k ?? '').replace(/[<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim()).filter((k) => k.length > 0 && k.length <= 60))].slice(0, 20)

export function liveSession(o: { botName?: string; keywords?: string[]; turns?: string[]; languages?: string[] }) {
  const recent = (o.turns ?? []).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
  const head = `A live voice call between the owner and their assistant${o.botName ? ` ${o.botName}` : ''} in the Tabs app.`
  let prompt = recent ? `${head}\nRecent turns:\n${recent}` : head
  if (prompt.length > PROMPT_MAX) prompt = `${head}\nRecent turns:\n${recent.slice(recent.length - (PROMPT_MAX - head.length - 16))}`
  const keywords = cleanKeywords([o.botName, 'Tabs', 'Claude Code', 'Cursor', ...(o.keywords ?? [])])
  return {
    type: 'session.update',
    session: {
      type: 'transcription',
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24000 },
          transcription: { model: LIVE_MODEL, delay: LIVE_DELAY, prompt, ...(keywords.length ? { keywords } : {}), ...(o.languages?.length ? { languages: o.languages } : {}) },
          turn_detection: null,
        },
      },
    },
  }
}

/** 16 kHz PCM16 → 24 kHz PCM16 (linear). The session format is 24 kHz. */
export function to24k(pcm16: Buffer): Buffer {
  const n = Math.floor(pcm16.length / 2)
  if (!n) return Buffer.alloc(0)
  const out = Math.floor((n * 3) / 2)
  const b = Buffer.alloc(out * 2)
  for (let i = 0; i < out; i++) {
    const x = (i * 2) / 3, j = Math.floor(x), f = x - j
    const a = pcm16.readInt16LE(j * 2), c = j + 1 < n ? pcm16.readInt16LE((j + 1) * 2) : a
    b.writeInt16LE(Math.round(a + (c - a) * f), i * 2)
  }
  return b
}

type Up = { send(s: string): void; close(): void; on(ev: string, f: (...a: any[]) => void): void; readyState: number }
export interface LiveDeps { connect?: (url: string, key: string) => Up }
const realConnect = (url: string, key: string): Up => new WebSocket(url, { headers: { authorization: `Bearer ${key}` } }) as unknown as Up

/** One renderer socket ↔ one upstream session. Exported for tests (`down` is the renderer side). */
export function bridge(down: { send(s: string): void; close(): void }, key: string, init: { botName?: string; onUsage?(u: { input_tokens?: unknown; output_tokens?: unknown } | undefined): void }, deps: LiveDeps = {}) {
  const up = (deps.connect ?? realConnect)(UPSTREAM_URL, key)
  let open = false, failed = false, turns: string[] = []
  const pending: string[] = []
  const commits: number[] = [] // commit send times, in order, matched to `committed` events
  const items = new Map<string, number>()
  const tell = (o: unknown) => { try { down.send(JSON.stringify(o)) } catch { /* renderer gone */ } }
  const fail = (why: string) => { if (failed) return; failed = true; log.warn('voice', `[live-stt] ${why}`); tell({ type: 'error', message: why }) }
  const sendUp = (o: unknown) => { const s = JSON.stringify(o); if (open) up.send(s); else pending.push(s) }
  up.on('open', () => { open = true; up.send(JSON.stringify(liveSession({ ...init, turns }))); for (const s of pending.splice(0)) up.send(s); tell({ type: 'ready' }) })
  up.on('error', (e: unknown) => fail(`upstream error: ${errMsg(e)}`))
  up.on('close', () => { if (!failed) fail('upstream closed') ; down.close() })
  up.on('message', (raw: unknown) => {
    let e: { type?: string; item_id?: string; delta?: string; transcript?: string; usage?: { input_tokens?: unknown; output_tokens?: unknown }; error?: { message?: string } }
    try { e = JSON.parse(String(raw)) } catch { return }
    if (e.type === 'input_audio_buffer.committed' && e.item_id) items.set(e.item_id, commits.shift() ?? Date.now())
    else if (e.type === 'conversation.item.input_audio_transcription.delta' && e.delta) tell({ type: 'delta', item: e.item_id, text: e.delta })
    else if (e.type === 'conversation.item.input_audio_transcription.completed') {
      const t0 = e.item_id ? items.get(e.item_id) : undefined
      if (e.item_id) items.delete(e.item_id)
      init.onUsage?.(e.usage)
      tell({ type: 'final', item: e.item_id, text: (e.transcript ?? '').trim(), ms: t0 ? Date.now() - t0 : undefined })
    } else if (e.type === 'conversation.item.input_audio_transcription.failed' || e.type === 'error') tell({ type: 'turn_error', message: e.error?.message ?? 'transcription failed' })
  })
  return {
    audio(pcm16k: Buffer) { if (!failed && pcm16k.length) sendUp({ type: 'input_audio_buffer.append', audio: to24k(pcm16k).toString('base64') }) },
    control(m: { type?: string; turns?: unknown }) {
      if (failed) return
      if (m.type === 'commit') { commits.push(Date.now()); sendUp({ type: 'input_audio_buffer.commit' }) }
      else if (m.type === 'clear') sendUp({ type: 'input_audio_buffer.clear' })
      else if (m.type === 'context' && Array.isArray(m.turns)) { turns = m.turns.filter((t): t is string => typeof t === 'string').slice(-4); if (open) up.send(JSON.stringify(liveSession({ ...init, turns }))) }
    },
    close() { try { up.close() } catch { /* already closed */ } },
  }
}

/** `GET /api/voice/live/ws?agentId=…`; the owner token travels as the `bearer.<token>` subprotocol, never in the URL. */
export function liveUpgrades(ctx: Ctx, deps: LiveDeps = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      if (ctx.plugins.isOff('voice') || !ctx.settings.get().voiceLive) return refuse(404, 'Not Found') // off by default (Settings > Voice), unverified
      const q = new URL(req.url ?? '/', 'http://x').searchParams
      if (q.has('token')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).find((s) => s.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal) { ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: '/api/voice/live/ws' }); return refuse(401, 'Unauthorized') }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      const key = getOpenAiKey(ctx)
      if (!key) return refuse(503, 'Service Unavailable') // fast, before any upgrade: the client's pickTranscriber then uses Apple STT / the file path (local whisper)
      const agent = q.get('agentId') ? ctx.agents.get(q.get('agentId')!) : undefined
      wss.handleUpgrade(req, socket, head, (ws) => {
        const untrack = trackSession(ctx, principal, () => ws.close(4401, 'revoked'))
        const b = bridge({ send: (s) => ws.send(s), close: () => ws.close() }, key, { botName: agent?.name, onUsage: (u) => recordStt(ctx, `openai:${LIVE_MODEL}`, 0, u, 'realtime') }, deps)
        ws.on('message', (data, isBinary) => {
          if (isBinary) b.audio(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer))
          else { try { b.control(JSON.parse(String(data))) } catch { /* ignore junk */ } }
        })
        ws.on('close', () => { untrack(); b.close() })
        ws.on('error', () => b.close())
      })
    },
  }]
}
