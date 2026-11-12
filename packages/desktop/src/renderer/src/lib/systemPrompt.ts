import type { SystemPromptResponse } from '@boathouse/protocol'

type Block = SystemPromptResponse['blocks'][number]
const isConnection = (b: Block) => /^(Not connected:|Enabled but not connected yet)/.test(b.text)

/** Plain title for each block, from its place in prompt.ts `systemBlocks`: product prompt, persona, optional connection note, then plugin context. */
export function blockTitles(blocks: Block[]): string[] {
  const plugin = blocks.filter((b, i) => i > 1 && !isConnection(b)).length
  let n = 0
  return blocks.map((b, i) => i === 0 ? 'Product prompt' : i === 1 ? "This Bot's persona and instructions" : isConnection(b) ? 'Connection state' : plugin > 1 ? `Plugin context ${++n}` : 'Plugin context')
}

/** Tag-like text such as <Checkbox> would be read as HTML and dropped; a backslash keeps it literal. Inline code spans are left as they are. */
const escapeTags = (t: string) => t.split(/(`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part.replace(/</g, '\\<'))).join('')

type Kind = 'blank' | 'fence' | 'table' | 'indent' | 'item' | 'plain'
const kindOf = (l: string): Kind => (l.trim() === '' ? 'blank' : /^[ \t]/.test(l) ? 'indent' : /^\|/.test(l) ? 'table' : /^([-*] |\d+\. )/.test(l) ? 'item' : 'plain')

/**
 * For the Rendered view only. Fenced code (``` and ~~~), table rows, indented lines and list items keep their structure; every other
 * source line stays its own paragraph and a standalone "Rules:" style line becomes bold. Tag-like text is escaped everywhere except
 * fences and indented code.
 */
export function forRendering(t: string): string {
  const src = t.split('\n')
  let fence = ''
  const kinds: Kind[] = []
  const lines = src.map((l, i) => {
    const m = /^\s*(```|~~~)/.exec(l)
    if (fence) { kinds[i] = 'fence'; if (m && m[1] === fence) fence = ''; return l }
    if (m) { fence = m[1]!; kinds[i] = 'fence'; return l }
    const k = (kinds[i] = kindOf(l))
    if (k === 'indent') return l
    const e = escapeTags(l)
    return k === 'plain' ? e.replace(/^([^\n-][^\n]{0,60}:)$/, '**$1**') : e
  })
  return lines.map((l, i) => {
    if (i === lines.length - 1) return l
    const a = kinds[i]!, b = kinds[i + 1]!
    const together = a === 'blank' || b === 'blank' || (a === b && a !== 'plain') || (a === 'item' && b === 'indent') || (a === 'indent' && b === 'item')
    return l + (together ? '\n' : '\n\n')
  }).join('')
}
