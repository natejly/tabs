import type { Settings } from '@boathouse/protocol'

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
