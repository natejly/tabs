import type { Settings } from '@boathouse/protocol'
import { localeTag } from '../../../shared/i18n'

/** A paste this long (bytes of UTF-16 code units is close enough) becomes a text-file attachment instead of filling the box. */
export const LARGE_PASTE_CHARS = 32 * 1024

/** Whether Enter (with `mod` = ⌘/Ctrl held) should send under the owner's send shortcut. Shift+Enter is handled by the caller and is always a newline. */
export function enterSends(shortcut: Settings['sendShortcut'] | undefined, mod: boolean, text: string): boolean {
  if (mod || !shortcut || shortcut === 'enter') return true
  return shortcut === 'modMultiline' && !text.includes('\n')
}

/** The part of a streaming reply made of finished paragraphs: up to the last blank line that is not inside an open code fence. */
export function finishedBlocks(text: string): string {
  let end = 0, fence = false
  const re = /\n\n|```/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0] === '```') fence = !fence
    else if (!fence) end = m.index
  }
  return text.slice(0, end)
}

/** A message is capped here; a paste that would go past it becomes a text attachment whatever the large-paste switch says. */
export const MAX_PROMPT_CHARS = 120_000

/** Whether a paste of `pasted` into a box already holding `current` should become a text-file attachment. */
export function pasteBecomesFile(pasted: string, current: string, largePasteOn: boolean): boolean {
  return (largePasteOn && pasted.length >= LARGE_PASTE_CHARS) || current.length + pasted.length > MAX_PROMPT_CHARS
}

/** Inline validation under the box: null while the message fits. */
export const promptLengthError = (text: string): string | null =>
  text.length > MAX_PROMPT_CHARS ? `Messages are limited to ${MAX_PROMPT_CHARS.toLocaleString(localeTag())} characters (${(text.length - MAX_PROMPT_CHARS).toLocaleString(localeTag())} too many). Attach the rest as a file.` : null

/**
 * ArrowUp / ArrowDown through the owner's earlier prompts, newest first. `at` is the position in `history` (-1 = the draft, not recalling).
 * Returns the new position and the text to show; the draft the owner had typed comes back when they walk past the newest prompt.
 */
export function recallStep(history: readonly string[], at: number, dir: 'up' | 'down', draft: string): { at: number; text: string } | null {
  if (dir === 'up') {
    if (at + 1 >= history.length) return null
    return { at: at + 1, text: history[at + 1]! }
  }
  if (at < 0) return null
  return at === 0 ? { at: -1, text: draft } : { at: at - 1, text: history[at - 1]! }
}

/** The owner's own sent prompts, newest first, de-duplicated against the one before. */
export function promptHistory(entries: readonly { body: { kind: string; text?: string; initiator?: string; from?: unknown; withdrawn?: boolean } }[]): string[] {
  const out: string[] = []
  for (let i = entries.length - 1; i >= 0; i--) {
    const b = entries[i]!.body
    if (b.kind !== 'user_message' || b.initiator !== 'user' || b.from || b.withdrawn || !b.text?.trim()) continue
    if (out.at(-1) !== b.text) out.push(b.text)
  }
  return out
}

/** Whether a key pressed while focus sits on the transcript (not a field) should be handed to the composer: a printable character with no ⌘/Ctrl, and not a digit (an open question's option shortcut). */
export function redirectsToComposer(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; isComposing?: boolean }, hasQuestion: boolean): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.key.length !== 1) return false
  if (hasQuestion && /\d/.test(e.key)) return false
  return e.key !== ' '
}

/** `@`-less path text to drop into the box for dropped folders, quoted when it holds a space. */
export const folderPathText = (paths: readonly string[]): string => paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(' ')
