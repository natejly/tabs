import { speakBlob, voiceInfo } from '../api'
import { pickEngine } from './speech'
import { vd } from './voiceApi'
import type { VoiceSettings } from '@boathouse/protocol'

// One utterance at a time: local `say` (desktop main) or OpenAI audio on a blob URL.
let speaking = false
let token = 0
let audio: HTMLAudioElement | null = null
let url: string | null = null
const subs = new Set<() => void>()
const setSpeaking = (v: boolean) => { speaking = v; subs.forEach((f) => f()) }

export const subscribeSpeaking = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const isSpeaking = () => speaking

function drop() {
  audio?.pause(); audio = null
  if (url) { URL.revokeObjectURL(url); url = null }
}

export function stopSpeaking(): void {
  if (!speaking && !audio) return
  token++
  drop()
  void vd().stopSaying().catch(() => {})
  setSpeaking(false)
}

export async function speak(text: string, s: VoiceSettings): Promise<void> {
  stopSpeaking()
  const my = ++token
  setSpeaking(true)
  try {
    const hasKey = s.engine === 'openai' ? (await voiceInfo().catch(() => null))?.openaiVoices.length : 0
    if (my !== token) return
    if (pickEngine(s, !!hasKey) === 'openai') {
      const blob = await speakBlob(text, s.openaiVoice)
      if (my !== token) return
      url = URL.createObjectURL(blob)
      const a = (audio = new Audio(url))
      await new Promise<void>((done) => { a.onended = () => done(); a.onerror = () => done(); a.play().catch(() => done()) })
    } else await vd().say(text)
  } catch { /* speech is best-effort */ } finally {
    if (my === token) { drop(); setSpeaking(false) }
  }
}
