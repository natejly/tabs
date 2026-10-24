import { VOICE_PROSE_INSTRUCTION, toSpeakable } from '@boathouse/protocol'
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import WebSocket, { WebSocketServer } from 'ws'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { makeAuthenticate } from '../../auth.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import { buildSnapshot } from '../../snapshot.js'
import { getOpenAiKey } from './key.js'
import { slidingLimiter } from './limit.js'
import { OPENAI_VOICES } from './speech.js'

const UPSTREAM = 'wss://api.openai.com/v1/realtime?model=gpt-realtime'
const PATH = /^\/api\/voice\/realtime$/
const MAX_CHARS = 4000
const MAX_QUEUED = 256
const SPEAK_INSTRUCTIONS = 'You are a voice. You never answer, chat or decide anything. You only read aloud the text you are given, exactly as written.'
const READ_ALOUD = 'Read the user message aloud exactly as written, word for word. Add nothing, skip nothing, answer nothing.'
export const rt = { idleMs: 10 * 60_000, pingMs: 30_000 }

/** The slice of a ws socket the relay uses; tests pass EventEmitters with send/close/readyState. */
export interface Sock {
  readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  on(ev: string, fn: (...a: any[]) => void): unknown
  once(ev: string, fn: (...a: any[]) => void): unknown
  ping?(): void
  terminate?(): void
}
export interface Deps { connect?(url: string, headers: Record<string, string>): Sock; allowSpeak?(): boolean; now?: () => number }

const OPEN = 1
// ponytail: whitelist of client events forwarded; a new event the client needs must be added here by hand.
const PASS = new Set(['input_audio_buffer.append', 'input_audio_buffer.clear', 'response.cancel'])

export interface RealtimeTool { type: 'function'; name: string; description: string; parameters: { type: 'object'; properties: Record<string, object>; required: string[] } }
/** Speech-to-speech: the model answers. Absent: it only transcribes and reads aloud. */
export interface SpeechSession { instructions: string; tools?: RealtimeTool[] }

/** The Bot's own instructions, then the spoken-prose rule. */
export function speechInstructions(bot: string): string {
  const own = bot.trim()
  return own ? `${own}\n\n${VOICE_PROSE_INSTRUCTION}` : VOICE_PROSE_INSTRUCTION
}

// ponytail: first 32 tools. A call to any of them is handed to the Bot, which has the full list. Raise the cap if a needed tool is past it.
const TOOL_CAP = 32
export function realtimeTools(defs: { name: string; description: string; properties: Record<string, object>; required: string[] }[]): RealtimeTool[] {
  return defs.filter((d) => d.name !== 'voice_speak').slice(0, TOOL_CAP).map((d) => ({
    type: 'function', name: d.name, description: d.description.slice(0, 300),
    parameters: { type: 'object', properties: d.properties, required: d.required },
  }))
}

export const sessionUpdate = (voice: string, silence: number, speech?: SpeechSession) => ({
  type: 'session.update',
  session: {
    type: 'realtime', output_modalities: ['audio'], instructions: speech?.instructions ?? SPEAK_INSTRUCTIONS,
    ...(speech?.tools?.length ? { tools: speech.tools, tool_choice: 'auto' as const } : {}),
    audio: {
      input: { format: { type: 'audio/pcm', rate: 24000 }, transcription: { model: 'gpt-4o-mini-transcribe' }, turn_detection: { type: 'server_vad', create_response: !!speech, interrupt_response: true, silence_duration_ms: silence } },
      output: { format: { type: 'audio/pcm', rate: 24000 }, voice },
    },
  },
})
const speakEvent = (text: string) => ({
  type: 'response.create',
  response: { conversation: 'none', output_modalities: ['audio'], instructions: READ_ALOUD, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }] },
})

/** Joins an authenticated client socket to an upstream Realtime socket. Without `speech` the model only transcribes and reads aloud. With it, the model answers; a tool call is forwarded and the client hands that turn to the Bot. */
export function relay(o: { client: Sock; upstream: Sock; voice: string; silence: number; allowSpeak: () => boolean; audit: (a: { ms: number; speaks: number }) => void; idleMs?: number; pingMs?: number; speech?: SpeechSession }): void {
  const { client, upstream } = o
  const t0 = Date.now()
  let speaks = 0, ready = false, done = false, alive = true
  const queue: string[] = []
  const toClient = (e: object) => { if (client.readyState === OPEN) client.send(JSON.stringify(e)) }
  const toUp = (e: object) => {
    const s = JSON.stringify(e)
    if (ready) upstream.send(s)
    else if (queue.length < MAX_QUEUED) queue.push(s)
  }
  let idle: NodeJS.Timeout
  const bump = () => { clearTimeout(idle); idle = setTimeout(() => client.close(1000, 'idle'), o.idleMs ?? rt.idleMs); idle.unref() }
  // A client that vanished without a close frame is dropped within two ping periods.
  const ping = setInterval(() => (alive ? ((alive = false), client.ping?.()) : client.terminate?.()), o.pingMs ?? rt.pingMs)
  ping.unref()
  client.on('pong', () => { alive = true })
  bump()
  const finish = (msg?: string) => {
    if (done) return
    done = true
    clearTimeout(idle)
    clearInterval(ping)
    o.audit({ ms: Date.now() - t0, speaks })
    if (msg) toClient({ type: 'relay.error', message: msg })
    if (client.readyState === OPEN) client.close(msg ? 1011 : 1000, msg ? 'upstream' : 'bye')
    upstream.close()
  }
  client.on('error', () => {})
  client.once('close', () => finish())
  upstream.on('error', () => finish("Couldn't reach OpenAI. Check the internet connection."))
  upstream.once('close', () => finish('OpenAI closed the voice connection. Try again.'))

  client.on('message', (data: Buffer | string, isBinary?: boolean) => {
    bump()
    if (isBinary) return
    let m: any
    try { m = JSON.parse(String(data)) } catch { return }
    if (!m || typeof m !== 'object') return
    if (PASS.has(m.type)) return toUp(m.type === 'input_audio_buffer.append' ? { type: m.type, audio: m.audio } : { type: m.type })
    if (m.type !== 'speak') return
    if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > MAX_CHARS) return toClient({ type: 'relay.error', message: 'That text cannot be read aloud.' })
    const spoken = toSpeakable(m.text)
    if (!spoken) return toClient({ type: 'relay.error', message: 'That text cannot be read aloud.' })
    if (!o.allowSpeak()) return toClient({ type: 'relay.error', message: 'Too many voice requests. Try again in a minute.' })
    speaks++
    toUp(speakEvent(spoken))
  })
  upstream.on('message', (data: Buffer | string) => {
    const s = String(data)
    if (client.readyState === OPEN) client.send(s)
    if (ready) return
    let t: unknown
    try { t = JSON.parse(s).type } catch { return }
    if (t !== 'session.updated') return
    ready = true
    for (const q of queue.splice(0)) upstream.send(q)
    toClient({ type: 'relay.ready' })
  })
  const hello = () => upstream.send(JSON.stringify(sessionUpdate(o.voice, o.silence, o.speech)))
  if (upstream.readyState === OPEN) hello()
  else upstream.once('open', hello)
}

/** E2E stand-in: accepts the session update and never dials OpenAI. */
function e2eUpstream(): Sock {
  const ee = new EventEmitter()
  const sock: Sock = {
    readyState: OPEN,
    send(data: string) {
      let t = ''
      try { t = JSON.parse(data).type } catch { return }
      if (t === 'session.update') ee.emit('message', JSON.stringify({ type: 'session.updated' }))
    },
    close() { this.readyState = 3; ee.emit('close') },
    on: (ev, fn) => ee.on(ev, fn),
    once: (ev, fn) => ee.once(ev, fn),
    ping() {},
    terminate() { this.close() },
  }
  return sock
}

export function realtimeUpgrades(ctx: Ctx, deps: Deps = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  const allowSpeak = deps.allowSpeak ?? slidingLimiter(120, 60_000, deps.now) // ponytail: its own window, not shared with POST /speak
  return [{
    pattern: PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      const u = new URL(req.url ?? '', 'http://x')
      // Tokens in a URL land in logs: refuse them outright, even next to a valid header.
      if (u.searchParams.has('token')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).find((s) => s.startsWith('bearer.'))?.slice(7)
      if (!makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)) {
        ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: u.pathname })
        return refuse(401, 'Unauthorized')
      }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      if (ctx.settings.get().halted) return refuse(403, 'Forbidden')
      const voice = u.searchParams.get('voice') ?? 'alloy'
      const silence = Math.min(2000, Math.max(300, Math.round(Number(u.searchParams.get('silence') ?? 500)) || 500))
      if (!OPENAI_VOICES.includes(voice)) return refuse(400, 'Bad Request')
      const answer = u.searchParams.get('mode') === 's2s'
      const agent = answer ? ctx.agents.get(u.searchParams.get('agent') ?? '') : undefined
      let speech: SpeechSession | undefined
      if (answer) {
        let tools: RealtimeTool[] = []
        if (agent) { try { tools = realtimeTools(buildSnapshot(ctx, agent).defs) } catch { tools = [] } }
        speech = { instructions: speechInstructions(agent?.instructions ?? ''), tools }
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        const key = getOpenAiKey(ctx)
        if (!key) return void ws.close(1008, 'no key')
        const connect = deps.connect ?? (process.env.BOATHOUSE_VOICE_MOCK === '1' ? () => e2eUpstream() : (url: string, headers: Record<string, string>) => new WebSocket(url, { headers }))
        const upstream = connect(UPSTREAM, { authorization: `Bearer ${key}` })
        relay({ client: ws, upstream, voice, silence, allowSpeak, audit: (a) => ctx.audit.log('voice.realtime', undefined, a), ...(speech ? { speech } : {}) })
      })
    },
  }]
}
