import type { SystemPromptResponse } from '@boathouse/protocol'

type Block = SystemPromptResponse['blocks'][number]
const isConnection = (b: Block) => /^(Not connected:|Enabled but not connected yet)/.test(b.text)

/** Plain title for each block, from its place in prompt.ts `systemBlocks`: product prompt, persona, optional connection note, then plugin context. */
export function blockTitles(blocks: Block[]): string[] {
  const plugin = blocks.filter((b, i) => i > 1 && !isConnection(b)).length
  let n = 0
  return blocks.map((b, i) => i === 0 ? 'Product prompt' : i === 1 ? "This Bot's persona and instructions" : isConnection(b) ? 'Connection state' : plugin > 1 ? `Plugin context ${++n}` : 'Plugin context')
}

/** Tag-like text such as <Checkbox> would be read as HTML and dropped; a backslash keeps it literal. Code spans and fences are left as they are. */
const escapeTags = (t: string) => t.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part.replace(/</g, '\\<'))).join('')

const isItem = (l: string) => /^(- |\d+\. )/.test(l)

/** For the Rendered view only: a standalone "Rules:" style line becomes bold, and every source line stays its own paragraph (a single newline becomes a blank line unless both lines are list items). */
export function forRendering(t: string): string {
  const lines = escapeTags(t).replace(/^([^\n-][^\n]{0,60}:)$/gm, '**$1**').split('\n')
  return lines.map((l, i) => {
    const next = lines[i + 1]
    if (next === undefined) return l
    return l + (l === '' || next === '' || (isItem(l) && isItem(next)) ? '\n' : '\n\n')
  }).join('')
}
