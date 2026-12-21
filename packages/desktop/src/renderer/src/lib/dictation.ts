import { useSyncExternalStore } from 'react'

/** Longest single recording (T3's limit): the host finishes it by itself. */
export const MAX_DICTATION_MS = 5 * 60_000
/** How often a streaming recording asks for a rolling partial. */
export const PARTIAL_EVERY_MS = 2000

/** ⌘D or ⌘⇧D (Ctrl on other systems) toggles dictation in a composer; Esc discards while recording. */
export function dictateShortcut(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean }, mac: boolean, recording: boolean): 'toggle' | 'cancel' | null {
  if (e.key.toLowerCase() === 'd' && !e.altKey && !e.repeat && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return 'toggle'
  if (recording && e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return 'cancel'
  return null
}
export const dictateLabel = (mac: boolean): string => `${mac ? '⌘D' : 'Ctrl+D'} in a message box · Esc discards`

/** Put `text` where the caret is (replacing a selection), with a space before it when the words before it need one. Returns the new value and caret. */
export function insertAt(cur: string, start: number | null, end: number | null, text: string): { value: string; caret: number } {
  const a = start ?? cur.length, b = end ?? cur.length
  const pre = cur.slice(0, a), ins = (pre && !/\s$/.test(pre) ? ' ' : '') + text
  return { value: pre + ins + cur.slice(b), caret: pre.length + ins.length }
}

/** Which engine reads a clip: the server's own choice when it can, else the page decides from what is ready. `local` clips are converted to WAV in the page first (no ffmpeg needed). */
export function clipEngine(info: { dictation: { available: boolean }; transcriber: { effective?: string } }): 'local' | 'openai' | null {
  if (!info.dictation.available) return null
  return info.transcriber.effective === 'local' ? 'local' : 'openai'
}

// One recording at a time, app-wide. `target` names the composer that owns it (a Bot id, or 'code-start' for the Sessions box).
let state: { target: string | null; partial: string } = { target: null, partial: '' }
const subs = new Set<() => void>()
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const setDictation = (s: { target: string | null; partial?: string }): void => { state = { target: s.target, partial: s.partial ?? '' }; subs.forEach((f) => f()) }
export const getDictation = () => state
/** The recording state for one composer; `recording` is true only while it is the owner of the open recording. */
export function useDictation(target: string): { recording: boolean; partial: string } {
  const s = useSyncExternalStore(sub, () => state)
  return s.target === target ? { recording: true, partial: s.partial } : { recording: false, partial: '' }
}
