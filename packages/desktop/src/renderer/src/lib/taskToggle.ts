/** Flip the `n`th Markdown task checkbox (`- [ ]` / `- [x]`, in document order, outside code fences) and return the new text, or null when there is no such box. Line endings and everything else stay as they were. */
export function toggleTask(src: string, n: number): string | null {
  const parts = src.split(/(\r\n|\n)/) // keep each line's own ending (even mixed)
  let fence: string | null = null, seen = 0
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i]!
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (f) { if (!fence) fence = f[0]!.repeat(f.length); else if (f.startsWith(fence[0]!) && f.length >= fence.length) fence = null; continue }
    if (fence) continue
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(line)
    if (!m) continue
    if (seen++ === n) { parts[i] = m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + line.slice(m[0].length); return parts.join('') }
  }
  return null
}
