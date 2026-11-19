/** Cheap gate: only load the math plugins when the text could contain math (incl. a GitHub-style ```math fence). */
export const containsMath = (t: string): boolean => /\$|\\\(|\\\[|`{3}math/.test(t)

/** Is the fenced block ending at `endOffset` (from the markdown AST) closed? A streaming reply can end mid-fence; Mermaid renders only closed ones. */
export function mermaidClosed(text: string, endOffset: number): boolean {
  const line = text.slice(0, endOffset).trimEnd().split('\n').pop() ?? ''
  return /^\s{0,3}(`{3,}|~{3,})\s*$/.test(line)
}
