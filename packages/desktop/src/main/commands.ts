// Instant voice commands: a pure matcher, the hold router and the host. No electron imports, so tests never spawn anything.
// The transcript stays in main. The renderer only hears 'up' (dictate as usual) or 'cancel' (discard), never the words.
import {
  DEFAULT_COMMAND_PREFS, COMMAND_SEARCH_ENGINES as SEARCH_ENGINES, INSTANT_COMMAND_DENY_WORDS,
  type AppleSttEvent, type CommandPrefs, type CommandSearchId, type InstantCommandKind, type MediaKey, type WindowPosition,
} from '@boathouse/protocol'
import type { ActApp, ActClient } from './actProc'

export type Command =
  | { kind: 'open-app'; bundleId: string; name: string }
  | { kind: 'window'; position: WindowPosition }
  | { kind: 'media'; key: MediaKey }
  | { kind: 'search'; engine: CommandSearchId; query: string; url: string }

export const MAX_HOLD_MS = 120_000
// ponytail: tune after measuring on-device final latency on a real Mac.
export const FINAL_TIMEOUT_MS = 800
export const SHOW_HELD_AFTER_MS = 300
const MAX_QUERY = 200

const DENY = new Set(INSTANT_COMMAND_DENY_WORDS)
const words = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? []
export const denied = (transcript: string): boolean => words(transcript).some((w) => DENY.has(w))

const WINDOW: Record<string, WindowPosition> = {
  'move window left': 'left', 'move window right': 'right', 'move window up': 'top', 'move window down': 'bottom',
  'move window to the left': 'left', 'move window to the right': 'right', 'move window to the top': 'top', 'move window to the bottom': 'bottom',
  'window left': 'left', 'window right': 'right', 'center window': 'center', 'maximize window': 'maximize', 'full screen': 'maximize',
  'move window to next display': 'next-display', 'move window to the next display': 'next-display', 'next display': 'next-display',
}
const MEDIA: Record<string, MediaKey> = {
  pause: 'play-pause', 'pause music': 'play-pause', play: 'play-pause', 'play music': 'play-pause', resume: 'play-pause', 'resume music': 'play-pause',
  'next track': 'next', 'next song': 'next', skip: 'next', 'skip track': 'next', 'skip song': 'next',
  'previous track': 'previous', 'previous song': 'previous', 'last track': 'previous', 'last song': 'previous',
  'volume up': 'volume-up', 'turn it up': 'volume-up', louder: 'volume-up',
  'volume down': 'volume-down', 'turn it down': 'volume-down', quieter: 'volume-down',
  mute: 'mute', unmute: 'mute',
}

/** Exact name, or exact name with spaces removed, so "face time" finds FaceTime. */
function resolveApp(target: string, apps: readonly ActApp[]): ActApp | null {
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, '')
  const pick = (hits: ActApp[]): ActApp | null | undefined => {
    const ids = new Set(hits.map((a) => a.bundleId))
    return ids.size === 0 ? undefined : ids.size === 1 ? hits[0]! : null
  }
  const t1 = pick(apps.filter((a) => a.name.toLowerCase() === target || flat(a.name) === flat(target)))
  if (t1 !== undefined) return t1 // more than one tier-1 bundle is ambiguous even if tier 2 would find one
  if (target.length < 3) return null
  return pick(apps.filter((a) => ` ${a.name.toLowerCase().split(/\s+/).join(' ')} `.includes(` ${target} `))) ?? null
}

const OPEN = /^(open|launch) (the )?(.+?)( app)?$/

export function matchCommand(transcript: string, apps: readonly ActApp[], search: CommandPrefs['search']): Command | null {
  if (!transcript || /[\u0000-\u001f\u007f]/.test(transcript)) return null
  const t = transcript.trim().toLowerCase().replace(/[.,!?]+$/, '').replace(/\s+/g, ' ')
  if (!t) return null
  if (denied(t)) return null // first and unconditional: a deny word is never matched, even inside an app name
  const open = OPEN.exec(t)
  if (Object.hasOwn(WINDOW, t)) return { kind: 'window', position: WINDOW[t]! }
  if (Object.hasOwn(MEDIA, t)) return { kind: 'media', key: MEDIA[t]! }
  if (open) {
    const target = open[3]!
    if (!openTargetOk(target)) return null
    const app = resolveApp(target, apps)
    return app ? { kind: 'open-app', bundleId: app.bundleId, name: app.name } : null
  }
  const s = /^search (the web )?for (.+)$/.exec(t)
  if (s) {
    const query = s[2]!.trim()
    const engine = SEARCH_ENGINES.find((e) => e.id === search)
    if (!engine || !query || query.length > MAX_QUERY) return null
    return { kind: 'search', engine: engine.id, query, url: engine.url + encodeURIComponent(query) }
  }
  return null
}

function openTargetOk(target: string): boolean {
  return !/[/\\:]/.test(target) && !/http|www\.|\.com/.test(target)
}

const WINDOW_TEXT: Record<WindowPosition, string> = {
  left: 'Moved window left', right: 'Moved window right', top: 'Moved window up', bottom: 'Moved window down',
  center: 'Centered window', maximize: 'Maximized window', 'next-display': 'Moved window to next display',
}
const MEDIA_TEXT: Record<MediaKey, string> = {
  'play-pause': 'Paused or played music', next: 'Next track', previous: 'Previous track', 'volume-up': 'Volume up', 'volume-down': 'Volume down', mute: 'Muted or unmuted',
}

/** The visible result line. Never the search words. */
export function commandLine(c: Command): string {
  if (c.kind === 'open-app') return `Opened ${c.name}`
  if (c.kind === 'window') return WINDOW_TEXT[c.position]
  if (c.kind === 'media') return MEDIA_TEXT[c.key]
  return `Searched ${SEARCH_ENGINES.find((e) => e.id === c.engine)?.label ?? 'the web'}`
}

/** What the server audit row holds: the kind and a fixed target. Never the transcript or the search words. */
export function auditBody(c: Command): { kind: InstantCommandKind; target: string } {
  if (c.kind === 'open-app') return { kind: c.kind, target: 'app' } // app identity stays local: bundle ids are not a finite list the server can allow
  if (c.kind === 'window') return { kind: c.kind, target: c.position }
  if (c.kind === 'media') return { kind: c.kind, target: c.key }
  return { kind: c.kind, target: c.engine }
}

export function commandPrefs(raw: unknown): CommandPrefs {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return {
    on: typeof o.on === 'boolean' ? o.on : DEFAULT_COMMAND_PREFS.on,
    search: SEARCH_ENGINES.some((e) => e.id === o.search) ? (o.search as CommandSearchId) : 'off',
  }
}

export type RunResult = { ok: boolean; error?: string }
export interface RouterDeps {
  enabled(): boolean
  /** Locked, halted or in a call. */
  blocked(): boolean
  stt: { start(): void; commit(): void; discard(): void }
  apps(): readonly ActApp[]
  search(): CommandPrefs['search']
  run(c: Command): Promise<RunResult>
  audit(c: Command): void
  show(text: string, ms?: number): void
  clearShow(): void
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(t: unknown): void
}
type Release = (p: 'up' | 'cancel') => void

/** One fn hold at a time. Every `up` gets exactly one release: 'cancel' only when a command matched, else 'up'. */
export function createHoldRouter(d: RouterDeps) {
  let armed = false
  let listening = false
  let maxTimer: unknown
  let showTimer: unknown
  let waiting: { release: Release; timer: unknown } | null = null
  // The helper emits one final per speech segment, then 'done'. Only the whole utterance is judged, so a pause cannot hide a deny word.
  let parts: string[] = []

  const stopTimers = () => { d.clearTimer(maxTimer); d.clearTimer(showTimer); maxTimer = showTimer = undefined }
  const unlisten = () => { if (listening) { listening = false; d.clearShow() } }
  const disarm = () => { armed = false; stopTimers(); unlisten() }
  const settle = (p: 'up' | 'cancel') => { const w = waiting; waiting = null; if (w) { d.clearTimer(w.timer); w.release(p) } }

  async function exec(c: Command) {
    try { d.audit(c) } catch { /* auditing is best effort */ }
    let r: RunResult
    try { r = await d.run(c) } catch { r = { ok: false, error: 'Command failed' } }
    d.show(r.ok ? commandLine(c) : r.error ?? 'Command failed')
  }

  return {
    down() {
      if (waiting) { d.stt.discard(); settle('up') }
      parts = []
      stopTimers()
      unlisten()
      if (!d.enabled() || d.blocked()) { armed = false; return }
      armed = true
      d.stt.start()
      maxTimer = d.setTimer(() => {
        if (!armed) return
        d.stt.discard(); disarm()
        d.show('Hold too long, stopped listening')
      }, MAX_HOLD_MS)
      showTimer = d.setTimer(() => { if (armed) { listening = true; d.show('Listening', MAX_HOLD_MS) } }, SHOW_HELD_AFTER_MS)
    },
    up(release: Release) {
      if (!armed) { if (!waiting) release('up'); return }
      disarm()
      d.stt.commit()
      waiting = { release, timer: d.setTimer(() => { if (waiting) { d.stt.discard(); settle('up') } }, FINAL_TIMEOUT_MS) }
    },
    onStt(e: AppleSttEvent) {
      if (e.t === 'error' || e.t === 'exit') {
        if (waiting) { d.stt.discard(); settle('up') } else if (armed) disarm()
        return
      }
      if (e.t === 'final') { if (armed || waiting) parts.push(e.text); return }
      if (e.t !== 'done' || !waiting) return
      const w = waiting
      waiting = null
      d.clearTimer(w.timer)
      const c = d.blocked() ? null : matchCommand(parts.filter(Boolean).join(' '), d.apps(), d.search())
      if (!c) { w.release('up'); return }
      w.release('cancel') // the renderer drops its recording before anything runs
      void exec(c)
    },
    abort() {
      if (armed || waiting) d.stt.discard()
      disarm()
      settle('up')
    },
  }
}
export type HoldRouter = ReturnType<typeof createHoldRouter>
export interface HoldRoute { down(): void; up(release: Release): void; abort(): void }

export interface HostDeps {
  prefs: { get(): CommandPrefs; set(p: CommandPrefs): void }
  act: Pick<ActClient, 'request' | 'close' | 'setFn'>
  stt: { open(): Promise<boolean>; send(kind: 'M' | 'C' | 'D'): void; close(): void }
  openUrl(url: string): Promise<void> | void
  openAccessibility(): Promise<void> | void
  audit(body: { kind: InstantCommandKind; target: string }): void
  show(text: string, ms?: number): void
  clearShow(): void
  locked(): boolean
  halted(): boolean
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(t: unknown): void
}

const ACT_ERRORS: Record<string, string> = {
  accessibility: 'Allow Accessibility in System Settings to do that',
  locked: 'The Mac is locked',
}

/** Wires the router to the helpers. Handlers take settings only: a command or op never comes from a payload. */
export function createCommandsHost(d: HostDeps) {
  let apps: ActApp[] = []
  let accessibility: boolean | null = null
  let inCall = false
  let stopped = false
  let sttReady: Promise<unknown> = Promise.resolve()

  const enabled = () => !stopped && d.prefs.get().on
  const blocked = () => d.locked() || d.halted() || inCall

  async function refresh() {
    if (stopped || d.halted()) return
    const a = await d.act.request({ op: 'apps' })
    if (a.ok && a.apps) apps = a.apps
    const t = await d.act.request({ op: 'trusted' })
    if (t.ok && typeof t.trusted === 'boolean') accessibility = t.trusted
  }

  async function run(c: Command): Promise<RunResult> {
    if (!enabled() || blocked()) return { ok: false, error: 'Commands are paused' }
    let r: { ok: boolean; error?: string }
    if (c.kind === 'open-app') {
      if (!apps.some((a) => a.bundleId === c.bundleId)) return { ok: false, error: 'App not found' }
      r = await d.act.request({ op: 'open', bundleId: c.bundleId })
    } else if (c.kind === 'window') {
      r = await d.act.request({ op: 'window', position: c.position })
    } else if (c.kind === 'media') {
      r = await d.act.request({ op: 'media', key: c.key })
    } else {
      const e = SEARCH_ENGINES.find((x) => x.id === c.engine)
      if (!e || !c.url.startsWith(e.url) || d.prefs.get().search !== e.id) return { ok: false, error: 'Search is off' }
      await d.openUrl(c.url)
      r = { ok: true }
    }
    return r.ok ? r : { ok: false, error: ACT_ERRORS[r.error ?? ''] ?? 'Command failed' }
  }

  const router = createHoldRouter({
    enabled,
    blocked,
    stt: {
      start() {
        void refresh()
        const unavailable = () => router.onStt({ t: 'error', message: 'unavailable' }) // release now, not after FINAL_TIMEOUT_MS
        sttReady = d.stt.open().then((ok) => { if (ok) d.stt.send('M'); else unavailable() }, unavailable)
      },
      commit() { sttReady = sttReady.then(() => d.stt.send('C')) },
      discard() { sttReady = sttReady.then(() => d.stt.send('D')) },
    },
    apps: () => apps,
    search: () => d.prefs.get().search,
    run,
    audit: (c) => d.audit(auditBody(c)),
    show: d.show,
    clearShow: d.clearShow,
    setTimer: d.setTimer,
    clearTimer: d.clearTimer,
  })

  function sync() {
    if (enabled()) {
      if (!d.halted()) void d.stt.open()
      void refresh()
      void d.act.setFn((down) => { if (down) router.down(); else router.up(() => {}) }) // only the held fn key starts a command
      return
    }
    router.abort()
    void d.act.setFn(null)
    d.stt.close()
    d.act.close()
    accessibility = null
  }

  return {
    route: { down: () => router.down(), up: (r: Release) => router.up(r), abort: () => router.abort() } satisfies HoldRoute,
    onStt: (e: AppleSttEvent) => router.onStt(e),
    handlers: {
      'commands:getSettings': () => d.prefs.get(),
      'commands:setSettings': (patch: unknown) => {
        const next = commandPrefs({ ...d.prefs.get(), ...(patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) })
        d.prefs.set(next)
        sync()
        return next
      },
      'commands:status': () => ({ accessibility }),
      'commands:openAccessibility': () => d.openAccessibility(),
      'commands:callActive': (active: unknown) => { inCall = !!active },
    } as Record<string, (...a: any[]) => unknown>,
    sync,
    /** Stop all: abort any hold and kill both children. */
    halt() { router.abort(); d.stt.close(); d.act.close() },
    stop() { stopped = true; router.abort(); d.stt.close(); d.act.close() },
  }
}
export type CommandsHost = ReturnType<typeof createCommandsHost>
