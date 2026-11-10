import { useSyncExternalStore } from 'react'

const ASK = /^(help me|what is this\??)$/i

/** "help me" or "what is this?", with optional trailing punctuation. */
export function isHelpAsk(text: string): boolean {
  return ASK.test(text.trim().replace(/[.!]+$/, '').trim())
}

/** One sentence for the screen the owner is on. */
export function helpLine(where: { view: string; page?: string }): string {
  if (where.view === 'settings') return 'Settings is where you set phone alerts, how it looks, accounts, and a paired phone. Dev mode is on General, if you ever need it.'
  if (where.view === 'library') return 'Files is where notes and documents you have saved show up.'
  if (where.view === 'inbox') return 'This is the list of things waiting for you.'
  return 'This is your chat. Tap the microphone to keep talking.'
}

let current: string | null = null
const subs = new Set<() => void>()
const bump = () => subs.forEach((f) => f())

/** Shows the one-line reply and returns it, or null when this is not a help ask. */
export function showHelp(text: string, where: { view: string; page?: string }): string | null {
  if (!isHelpAsk(text)) return null
  current = helpLine(where)
  bump()
  return current
}

export function clearHelp(): void {
  if (!current) return
  current = null
  bump()
}

export function useHelpLine(): string | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => current, () => null)
}
