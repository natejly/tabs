import { useSyncExternalStore } from 'react'
import { domTextMap, indexOf, rangeFor, wordStart, seekSentence, READ_RATES, type TextMap } from './readAloudText'

/**
 * Read aloud with the system voices (speechSynthesis): one reply speaks at a time. The player (plugins/voice/ReadAloudBar) drives pause, seek and speed from here.
 * Word timings come from the voice's `boundary` events; a voice that sends none (most network voices) plays without highlight and the player says so.
 */
export type Timings = 'unknown' | 'yes' | 'no'
export interface ReadState { id: string | null; status: 'idle' | 'playing' | 'paused'; text: string; at: number; end: number; rate: number; voice: string; voiceLabel: string; timings: Timings }

const KEY = 'boathouse.readAloud'
const saved = (): { rate: number; voice: string } => {
  try { const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { rate?: number; voice?: string }; return { rate: (READ_RATES as readonly number[]).includes(j.rate ?? 0) ? j.rate! : 1, voice: typeof j.voice === 'string' ? j.voice : '' } } catch { return { rate: 1, voice: '' } }
}
const IDLE = (): ReadState => ({ id: null, status: 'idle', text: '', at: 0, end: 0, rate: saved().rate, voice: saved().voice, voiceLabel: '', timings: 'unknown' })
let state: ReadState = IDLE()
let map: TextMap | null = null
let gen = 0
let probe: ReturnType<typeof setTimeout> | undefined
let unclick: (() => void) | undefined
const subs = new Set<() => void>()
const set = (p: Partial<ReadState>) => { state = { ...state, ...p }; subs.forEach((f) => f()) }

export const speechSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
export const readState = (): ReadState => state
export const useReadState = (): ReadState => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, readState, readState)

/** Installed voices; `local` ones run on this Mac (no network). */
export const readVoices = (): { name: string; lang: string; local: boolean }[] => (speechSupported() ? window.speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang, local: v.localService })) : [])

/** Plain words for the voice: code blocks, links and markup marks do not read well. */
export const speakable = (md: string): string => md
  .replace(/```[\s\S]*?```/g, ' code block. ')
  .replace(/`([^`]*)`/g, '$1')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^[#>\-*+\d.\s]+(?=\S)/gm, '')
  .replace(/[*_~|]/g, '')
  .replace(/\s+/g, ' ')
  .trim()

const hl = (): { set(k: string, v: unknown): void; delete(k: string): void } | undefined => (globalThis as { CSS?: { highlights?: { set(k: string, v: unknown): void; delete(k: string): void } } }).CSS?.highlights
function mark(): void {
  const h = hl(), HL = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!h || !HL) return
  const r = map && state.timings === 'yes' && state.status !== 'idle' ? rangeFor(map, state.at, state.end) : null
  if (r) { h.set('read-aloud', new HL(r)); r.startContainer.parentElement?.scrollIntoView?.({ block: 'nearest' }) } else h.delete('read-aloud')
}

function endAll(): void {
  gen++; clearTimeout(probe); unclick?.(); unclick = undefined; map = null
  if (speechSupported()) window.speechSynthesis.cancel()
  set({ ...IDLE() }); hl()?.delete('read-aloud')
}

function say(from: number): void {
  const my = ++gen
  clearTimeout(probe)
  window.speechSynthesis.cancel()
  const rest = state.text.slice(from)
  if (!rest.trim()) return endAll()
  const u = new SpeechSynthesisUtterance(rest)
  u.rate = state.rate
  const v = window.speechSynthesis.getVoices().find((x) => x.name === state.voice) ?? window.speechSynthesis.getVoices().find((x) => x.default)
  if (v) { u.voice = v; u.lang = v.lang }
  // A network voice never sends word events; a local one usually does. Decide from the first event, or after a short wait.
  set({ status: 'playing', at: from, end: from, voiceLabel: v?.name ?? 'the system voice', timings: v && !v.localService ? 'no' : 'unknown' })
  u.onboundary = (e) => {
    if (my !== gen || (e.name && e.name !== 'word')) return
    const at = from + e.charIndex
    set({ timings: 'yes', at, end: at + (e.charLength || (/\S+/.exec(state.text.slice(at))?.[0].length ?? 1)) }); mark()
  }
  u.onend = () => { if (my === gen) endAll() }
  u.onerror = () => { if (my === gen) endAll() }
  window.speechSynthesis.speak(u)
  if (state.timings === 'unknown') probe = setTimeout(() => { if (my === gen && state.timings === 'unknown') set({ timings: 'no' }) }, 2000)
}

/** The rendered reply text next to a button, so the highlight can follow the real words on screen. */
export function replyElement(trigger: Element | null | undefined): Element | null {
  for (let a = trigger?.parentElement ?? null; a; a = a.parentElement) {
    const all = [...a.querySelectorAll('.md')].filter((m) => !m.contains(trigger!) && !!(trigger!.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_PRECEDING))
    if (all.length) return all[all.length - 1]!
  }
  return null
}

export interface PlayOpts { /** Markdown or plain text, used when there is no rendered element. */ text: string; el?: Element | null; from?: number }
export function play(id: string, o: PlayOpts): void {
  if (!speechSupported()) return
  endAll()
  map = o.el ? domTextMap(o.el) : null
  const text = map && map.text.trim() ? map.text : speakable(o.text)
  if (!(map && map.text.trim())) map = null
  if (!text) return
  set({ id, text })
  if (map && o.el) { // clicking a word in the reply continues from it
    const el = o.el, m = map
    const click = (e: Event) => {
      const me = e as MouseEvent, sel = window.getSelection()
      if (sel && !sel.isCollapsed) return
      const r = document.caretRangeFromPoint?.(me.clientX, me.clientY)
      const i = r ? indexOf(m, r.startContainer, r.startOffset) : -1
      if (i >= 0 && state.id === id) say(wordStart(state.text, i))
    }
    el.addEventListener('click', click)
    unclick = () => el.removeEventListener('click', click)
  }
  say(Math.max(0, Math.min(o.from ?? 0, text.length - 1)))
}

export const stop = endAll
export function togglePause(): void {
  if (state.status === 'playing') { window.speechSynthesis.pause(); set({ status: 'paused' }) } else if (state.status === 'paused') { window.speechSynthesis.resume(); set({ status: 'playing' }) }
}
/** Restart from the start of the current word (speech cannot seek inside an utterance). */
export const seekTo = (i: number): void => { if (state.id) say(wordStart(state.text, Math.max(0, Math.min(i, state.text.length - 1)))) }
export const skip = (dir: -1 | 1): void => { if (state.id) seekTo(seekSentence(state.text, state.at, dir)) }
export function setRate(rate: number): void {
  if (!(READ_RATES as readonly number[]).includes(rate)) return
  try { localStorage.setItem(KEY, JSON.stringify({ rate, voice: state.voice })) } catch { /* private mode */ }
  set({ rate }); if (state.id) say(state.at)
}
export function setVoice(voice: string): void {
  try { localStorage.setItem(KEY, JSON.stringify({ rate: state.rate, voice })) } catch { /* private mode */ }
  set({ voice }); if (state.id) say(state.at)
}

export function useReadAloud(id: string): { supported: boolean; on: boolean; toggle(text: string, trigger?: Element | null): void } {
  const on = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => state.id === id, () => false)
  return {
    supported: speechSupported(),
    on,
    toggle(text, trigger) { if (state.id === id) return endAll(); play(id, { text, el: replyElement(trigger) }) },
  }
}
