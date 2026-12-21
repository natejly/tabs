// The host-independent state machine behind ghost text: debounce, one abort per keystroke, anchor check, reuse, cache, breaker, guards.
// No DOM, no CodeMirror, no real timers: a Clock is injected, so every timing rule is testable. Cm.ts and the textarea host (TAB-5) both drive it.
import { matchFieldChord, type FieldKeyEvent } from '../../../../shared/fieldChords'
import type { CompleteRequest, CompleteResult } from './client'

export interface Clock {
  now(): number
  /** Calls `fn` after `ms`; returns the canceller. */
  after(ms: number, fn: () => void): () => void
}
export const realClock: Clock = { now: () => Date.now(), after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) } }

export interface Ghost { pos: number; text: string }

export interface Host {
  text(): string
  caret(): number
  selectionEmpty(): boolean
  composing(): boolean
  pickerOpen(): boolean
  dictating(): boolean
  /** Show (or clear, with null) the ghost. `fresh` is true for a new suggestion, false for a trim. */
  show(g: Ghost | null, fresh: boolean): void
  /** A new suggestion has stayed on screen; the host reads it out. */
  announce?(g: Ghost): void
}

export type EngineSettings = {
  /** This surface is switched on. */
  enabled: boolean
  speed: 'fast' | 'balanced' | 'frugal'
  maxLines: 1 | 2 | 3
  acceptKey: 'tab' | 'arrow'
  announce: boolean
  /** The model setting; part of the cache key. */
  model: string
}
export const DEFAULT_SETTINGS: EngineSettings = { enabled: true, speed: 'balanced', maxLines: 2, acceptKey: 'tab', announce: true, model: '' }

export interface EngineCfg {
  surface: 'editor' | 'composer' | 'coding-composer'
  streamId: string
  path?: string
  language?: string
  secret?: () => boolean
}

export interface EngineDeps {
  host: Host
  clock: Clock
  send: (req: CompleteRequest, signal: AbortSignal) => Promise<CompleteResult>
  settings: () => EngineSettings
  cfg: EngineCfg
}

export const CONTEXT_BEFORE = 2000
export const CONTEXT_AFTER = 800
const CACHE_MAX = 50
const CACHE_TTL = 5 * 60_000
const NONE_TTL = 30_000
const BREAKER_STEPS = [30_000, 60_000, 300_000]
const PAUSE_RETRY = 60_000
const ANNOUNCE_AFTER = 600
const SPEED = { fast: 0.6, balanced: 1, frugal: 2 } as const
const MIN_COMPOSER_CHARS = 12

export function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0).toString(36)
}

const isLocal = (model: string | undefined) => !!model && /^local[:/]/.test(model)

/** The model's answer made safe to show: control characters and ANSI escapes removed (never HTML), cut to `maxLines`, and null when it adds nothing. */
export function sanitize(text: string, req: Pick<CompleteRequest, 'prefix' | 'suffix' | 'maxLines'> & { surface?: CompleteRequest['surface'] }): string | null {
  // eslint-disable-next-line no-control-regex
  let s = text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b[@-_]/g, '').replace(/\r/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  if (req.surface === 'editor' && s.startsWith('\n')) {
    // A next-line suggestion: the line break is free, `maxLines` counts the lines after it (the first non-empty one first), so "One line" still shows the next line.
    const lines = s.split('\n').slice(1)
    while (lines.length && !lines[0]!.trim()) lines.shift()
    s = lines.length ? `\n${lines.slice(0, req.maxLines).join('\n')}` : ''
  } else s = s.split('\n').slice(0, req.maxLines).join('\n')
  if (!s.trim()) return null
  if (req.suffix.startsWith(s) || req.prefix.endsWith(s)) return null
  return s
}

export type Decision = 'accept' | 'word' | 'dismiss' | 'trigger' | 'pass'
export interface KeyOpts { pickerOpen?: boolean; composing?: boolean; acceptKey?: 'tab' | 'arrow'; atLineEnd?: boolean; mac?: boolean }

/** The one table that says what a key press does while a ghost may show. `pass` means the field handles the key as it always did. */
export function ghostKeyDecision(ghost: Ghost | null, e: FieldKeyEvent, o: KeyOpts = {}): Decision {
  if (o.composing || o.pickerOpen) return 'pass'
  const chord = matchFieldChord(e, o.mac)
  if (chord === 'trigger') return 'trigger'
  if (!ghost) return 'pass'
  if (o.acceptKey === 'arrow') {
    if (chord === 'accept') return 'pass'
    if (e.key === 'ArrowRight' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return o.atLineEnd === false ? 'pass' : 'accept'
  }
  return chord ?? 'pass'
}

type CacheEntry = { text: string | null; at: number }

export function createEngine(d: EngineDeps) {
  const { host, clock, cfg } = d
  let ghost: (Ghost & { id: number; anchor: string }) | null = null
  let ids = 0
  let cancelTimer: (() => void) | null = null
  let cancelAnnounce: (() => void) | null = null
  let inflight: AbortController | null = null
  let failures = 0
  let trips = 0
  let breakerUntil = 0
  let pausedUntil: number | null = null // 0 = until the next page load
  let pausedSlow = false
  let lastLocal = false
  let sig = ''
  const cache = new Map<string, CacheEntry>()
  const before = (text: string, pos: number) => hash(text.slice(Math.max(0, pos - 200), pos))
  const set = (): EngineSettings => d.settings()

  const cut = () => { cancelTimer?.(); cancelTimer = null; inflight?.abort(); inflight = null }
  const hide = () => {
    cancelAnnounce?.(); cancelAnnounce = null
    if (ghost) { ghost = null; host.show(null, false) }
  }
  const showNew = (text: string, pos: number, doc: string) => {
    ghost = { pos, text, id: ++ids, anchor: before(doc, pos) }
    host.show({ pos, text }, true)
    const id = ghost.id
    cancelAnnounce?.()
    cancelAnnounce = clock.after(ANNOUNCE_AFTER, () => { cancelAnnounce = null; if (ghost?.id === id && set().announce) host.announce?.({ pos: ghost.pos, text: ghost.text }) })
  }

  function paused(): boolean {
    if (pausedSlow) return true
    if (pausedUntil === null) return false
    if (pausedUntil > 0 && clock.now() >= pausedUntil) { pausedUntil = null; return false }
    return true
  }

  /** Why no request may start now, or null. A manual trigger skips the pause, breaker, length and blank-line rules. */
  function blocked(manual: boolean): string | null {
    const s = set()
    if (cfg.secret?.()) return 'secret'
    if (!s.enabled) return 'off'
    if (host.composing()) return 'composing'
    if (!host.selectionEmpty()) return 'selection'
    if (host.pickerOpen()) return 'picker'
    if (host.dictating()) return 'dictating'
    const text = host.text(), caret = host.caret()
    const eol = text.indexOf('\n', caret)
    if (!/^[\s)\]}"'`>]*$/.test(text.slice(caret, eol < 0 ? undefined : eol))) return 'mid-line'
    if (manual) return null
    if (paused()) return 'paused'
    if (clock.now() < breakerUntil) return 'breaker'
    const ls = text.lastIndexOf('\n', caret - 1) + 1
    if (!text.slice(ls, caret).trim()) return 'blank'
    if (cfg.surface !== 'editor') {
      const t = text.trim()
      if (t.length < MIN_COMPOSER_CHARS || /^\/\w*$/.test(t)) return 'short'
    }
    return null
  }

  function build(): { req: CompleteRequest; key: string; caret: number; text: string } {
    const text = host.text(), caret = host.caret(), s = set()
    let prefix = text.slice(Math.max(0, caret - CONTEXT_BEFORE), caret)
    if (caret > CONTEXT_BEFORE) { const nl = prefix.indexOf('\n'); if (nl >= 0) prefix = prefix.slice(nl + 1) }
    let suffix = text.slice(caret, caret + CONTEXT_AFTER)
    if (text.length > caret + CONTEXT_AFTER) { const nl = suffix.lastIndexOf('\n'); if (nl >= 0) suffix = suffix.slice(0, nl) }
    const req: CompleteRequest = {
      streamId: cfg.streamId, surface: cfg.surface, mode: 'line', prefix, suffix, maxLines: s.maxLines,
      ...(cfg.path ? { path: cfg.path } : {}), ...(cfg.language ? { language: cfg.language } : {}),
    }
    const key = hash([cfg.surface, prefix.slice(-400), suffix.slice(0, 100), s.model, req.mode, s.maxLines].join('\u0000'))
    return { req, key, caret, text }
  }

  const fresh = (e: CacheEntry) => d.clock.now() - e.at < (e.text === null ? NONE_TTL : CACHE_TTL)
  const remember = (key: string, text: string | null) => {
    cache.delete(key)
    cache.set(key, { text, at: clock.now() })
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  }

  function debounce(): number {
    const s = set()
    const base = lastLocal ? 120 : cfg.surface === 'editor' ? 200 : 250
    return Math.round(base * SPEED[s.speed])
  }

  async function fire(manual: boolean) {
    cancelTimer = null
    if (blocked(manual)) return
    const { req, key, caret, text } = build()
    const anchor = before(text, caret)
    const hit = manual ? undefined : cache.get(key)
    if (hit && fresh(hit)) { if (hit.text) showNew(hit.text, caret, text); return }
    inflight?.abort()
    const ac = new AbortController()
    inflight = ac
    let res: CompleteResult
    try { res = await d.send(req, ac.signal) } catch { res = { kind: 'failed' } }
    if (ac.signal.aborted || inflight !== ac) return
    inflight = null
    const now = host.text()
    const same = host.caret() === caret && before(now, caret) === anchor
    if (res.kind === 'aborted') return
    if (res.kind === 'failed') {
      if (++failures >= 3) { breakerUntil = clock.now() + BREAKER_STEPS[Math.min(trips, BREAKER_STEPS.length - 1)]!; trips++; failures = 0 }
      return
    }
    failures = 0
    if (res.kind === 'paused') {
      if (res.paused === 'slow') pausedSlow = true
      // Only "off" lasts until a reload. A cap or budget pause ends at `until`; a missing or already-passed `until` (clock skew) retries after a minute.
      else pausedUntil = res.paused === 'off' ? 0 : res.until && res.until > clock.now() ? res.until : clock.now() + PAUSE_RETRY
      return
    }
    trips = 0
    if (res.kind === 'none') { remember(key, null); return }
    lastLocal = isLocal(res.model) || /local/.test(res.strategy)
    const out = sanitize(res.text, { ...req, surface: cfg.surface })
    if (!out) { remember(key, null); return }
    remember(key, out)
    if (same) showNew(out, caret, now)
  }

  const schedule = (manual: boolean) => {
    cancelTimer?.()
    const hit = manual ? undefined : (() => { const { key } = build(); const e = cache.get(key); return e && fresh(e) ? e : undefined })()
    if (hit) { cancelTimer = null; void fire(false); return }
    cancelTimer = manual ? null : clock.after(debounce(), () => void fire(false))
    if (manual) void fire(true)
  }

  /** The reuse rule: the owner typed the start of the ghost. Returns the rest to keep, or undefined when it no longer fits. */
  function reuse(): { pos: number; text: string } | undefined {
    if (!ghost) return undefined
    const text = host.text(), caret = host.caret()
    if (caret < ghost.pos || before(text, ghost.pos) !== ghost.anchor) return undefined
    const typed = text.slice(ghost.pos, caret)
    if (ghost.text.startsWith(typed)) return { pos: caret, text: ghost.text.slice(typed.length) }
    if (typed.startsWith('\n') && ghost.text.startsWith('\n')) { // Enter: the editor indents its own way
      const gi = /^\n[ \t]*/.exec(ghost.text)![0], ti = /^\n[ \t]*/.exec(typed)![0]
      if (typed === ti) return { pos: caret, text: ghost.text.slice(gi.length) }
    }
    return undefined
  }

  /** Mirror of a context key: anything that changes what the answer means (exclusion rules, model) drops the cache. */
  function context(s: EngineSettings) {
    const next = `${s.model}|${s.maxLines}`
    if (sig && sig !== next) cache.clear()
    sig = next
  }

  return {
    /** The document or the selection changed (the owner typed, moved, pasted). */
    changed(): void {
      context(set())
      const r = reuse()
      if (r && r.text) {
        cut()
        ghost = { ...ghost!, pos: r.pos, text: r.text, anchor: before(host.text(), r.pos) }
        host.show({ pos: r.pos, text: r.text }, false)
        return
      }
      cut(); hide()
      if (r) { // typed all of it: nothing left to show, and no new request until the next keystroke
        return
      }
      if (blocked(false)) return
      schedule(false)
    },
    /** The document was changed by code (a value set, the composer cleared, a template inserted): not typing, so no reuse; drop the ghost and ask nothing until the owner types. */
    external(): void { context(set()); cut(); hide() },
    /** An accept inserted `rest`'s head; keep what is left (or nothing) with no request. */
    accepted(rest: Ghost | null): void {
      cut()
      cancelAnnounce?.(); cancelAnnounce = null
      if (rest && rest.text) { ghost = { ...ghost!, pos: rest.pos, text: rest.text, anchor: before(host.text(), rest.pos) }; host.show(rest, false) }
      else { ghost = null; host.show(null, false) }
    },
    /** Esc: drop the ghost; nothing new until the next change. */
    dismiss(): void { cut(); hide() },
    /** The manual chord: ask now, whatever the pause or breaker says. */
    trigger(): void { cut(); hide(); context(set()); if (!blocked(true)) schedule(true) },
    ghost: (): Ghost | null => (ghost ? { pos: ghost.pos, text: ghost.text } : null),
    dispose(): void { cut(); hide(); cache.clear() },
    /** For tests and diagnostics. */
    state: () => ({ failures, breakerUntil, paused: paused(), cached: cache.size, pending: !!cancelTimer, inflight: !!inflight }),
  }
}
export type Engine = ReturnType<typeof createEngine>
