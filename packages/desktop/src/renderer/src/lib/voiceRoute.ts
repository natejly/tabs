import type { VoiceEngineChoice } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'

export type VoiceOrigin = 'typed' | 'ptt' | 'wake' | 'handsfree'

/** The saved choice. `auto` follows the key. A concrete engine stays when the key is added or removed. */
export function enginesFor(choice: { stt: VoiceEngineChoice; tts: VoiceEngineChoice }, hasKey: boolean): { stt: 'local' | 'openai'; tts: 'local' | 'openai' } {
  const one = (c: VoiceEngineChoice): 'local' | 'openai' => (c === 'auto' ? (hasKey ? 'openai' : 'local') : c)
  return { stt: one(choice.stt), tts: one(choice.tts) }
}

/**
 * Which engine transcribes a push-to-talk clip.
 * Auto uses OpenAI when a key is saved, otherwise local whisper. A manual pick is returned as saved.
 * Auto with no key and no local model yet cannot dictate.
 */
export function dictationEngine(choice: VoiceEngineChoice, hasKey: boolean, localReady: boolean): 'local' | 'openai' | null {
  if (choice === 'openai') return 'openai'
  if (choice === 'local') return 'local'
  if (hasKey) return 'openai'
  return localReady ? 'local' : null
}

const HEAR = /\b(say it|say that|read (that|this|it) out loud|read aloud|out loud|speak (that|this|it))\b/i

export const wantsSpoken = (text: string): boolean => HEAR.test(text)

/** Push-to-talk, the wake word, and a hands-free session are spoken and written. Typing is text unless the owner asked to hear it. */
export function replyRoute(origin: VoiceOrigin, userText: string): { text: true; speak: boolean } {
  if (origin === 'ptt' || origin === 'wake' || origin === 'handsfree') return { text: true, speak: true }
  return { text: true, speak: wantsSpoken(userText) }
}

/** Hands-free already plays Realtime or its own TTS, so a second player would talk over it. */
export function shouldPlayTts(origin: VoiceOrigin, userText: string, handsFreeActive: boolean): boolean {
  if (!replyRoute(origin, userText).speak) return false
  return origin !== 'handsfree' && !handsFreeActive
}

export function handsFreeButton(on: boolean): { pressed: boolean; label: string; live: boolean } {
  return { pressed: on, label: on ? 'Turn off hands-free voice' : 'Hands-free voice', live: on }
}

const turns = new Map<string, { origin: VoiceOrigin; text: string }>()

export function markTurn(agentId: string, origin: VoiceOrigin, text: string): void {
  turns.set(agentId, { origin, text })
}
export function takeTurn(agentId: string): { origin: VoiceOrigin; text: string } | null {
  const t = turns.get(agentId) ?? null
  if (t) turns.delete(agentId)
  return t
}
export function clearTurns(): void { turns.clear() }

let recording = false
let wakeArmed = false
const uiSubs = new Set<() => void>()
const bumpUi = () => uiSubs.forEach((f) => f())
const subUi = (f: () => void) => { uiSubs.add(f); return () => { uiSubs.delete(f) } }
export const setPttRecording = (v: boolean) => { if (recording !== v) { recording = v; bumpUi() } }
export const setWakeArmed = (v: boolean) => { if (wakeArmed !== v) { wakeArmed = v; bumpUi() } }
export const usePttRecording = () => useSyncExternalStore(subUi, () => recording)
export const useWakeArmed = () => useSyncExternalStore(subUi, () => wakeArmed)
