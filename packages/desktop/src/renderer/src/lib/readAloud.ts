import { useSyncExternalStore } from 'react'

/** Read aloud with the system voice (speechSynthesis). One reply speaks at a time; starting another, or Stop, cuts the first. */
let current: string | null = null
const subs = new Set<() => void>()
const set = (id: string | null) => { current = id; subs.forEach((f) => f()) }
export const speechSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'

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

export function useReadAloud(id: string): { supported: boolean; on: boolean; toggle(text: string): void } {
  const on = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => current === id, () => false)
  return {
    supported: speechSupported(),
    on,
    toggle(text) {
      window.speechSynthesis.cancel()
      if (current === id) return set(null)
      const u = new SpeechSynthesisUtterance(speakable(text))
      u.onend = u.onerror = () => { if (current === id) set(null) }
      set(id)
      window.speechSynthesis.speak(u)
    },
  }
}
