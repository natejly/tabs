// After T3 Code's markdownStreamBlocks (MIT, Copyright (c) 2026 T3 Tools Inc.): a streaming reply is split into settled blocks and one open tail,
// so each token re-parses only the tail and the blocks above keep their DOM (no re-layout, no lost selection).

/**
 * Splits streamed markdown at blank lines that close a block: outside a ``` or ~~~ fence, and only where the next line starts at column 0
 * (an indented line after a blank one continues a list item or is code, so it stays with the block above).
 * `done` never changes once emitted for a growing text; `tail` is the block still being written.
 */
export function streamBlocks(text: string): { done: string[]; tail: string } {
  const lines = text.split('\n')
  const done: string[] = []
  let start = 0
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)
    if (f) { if (!fence) fence = f[1]![0]!.repeat(f[1]!.length); else if (l.trim().startsWith(fence) && l.trim().replace(/[`~]/g, '') === '') fence = null; continue }
    if (fence || l.trim() !== '') continue
    // A blank line: the block above closes only if a later line exists and starts flush left (not a list continuation or indented code).
    let j = i + 1
    while (j < lines.length && lines[j]!.trim() === '') j++
    if (j >= lines.length) break // nothing after it yet: the next token may still indent
    if (/^\s/.test(lines[j]!)) continue
    const block = lines.slice(start, i).join('\n')
    if (block.trim()) done.push(block)
    start = j
    i = j - 1
  }
  return { done, tail: lines.slice(start).join('\n') }
}

/** How a coding session's streaming reply shows: live text (the default), finished paragraphs only, or nothing until the reply lands. A project's own setting wins; otherwise Chat's "Show finished paragraphs" applies and "Wait for the full reply" leaves the live text as it was. */
export type CodeStreaming = 'live' | 'paragraph' | 'full'
export const codeStreaming = (project: 'full' | 'paragraph' | undefined, global: 'full' | 'paragraph' | undefined): CodeStreaming => (project === 'full' ? 'full' : project === 'paragraph' || (!project && global === 'paragraph') ? 'paragraph' : 'live')
/** The part of the streaming text to show under `mode` (null = nothing yet). */
export function shownPartial(text: string | null, mode: CodeStreaming): string | null {
  if (!text || mode === 'live') return text
  if (mode === 'full') return null
  const d = streamBlocks(text).done.join('\n\n')
  return d || null
}
