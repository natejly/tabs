// "Hide whitespace" for a pull request diff: a removed line and the added line that replaces it, equal but for whitespace, become one unchanged line.
const squash = (l: string): string => l.replace(/\s+/g, '')

/** Works on one file's unified patch; hunk counts stay valid because each pair becomes one context line standing for the same old and new line. */
export function ignoreWhitespace(patch: string | undefined): string | undefined {
  if (!patch) return patch
  const lines = patch.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length;) {
    if (!lines[i]!.startsWith('-') || lines[i]!.startsWith('---')) { out.push(lines[i++]!); continue }
    let d = i; while (d < lines.length && lines[d]!.startsWith('-') && !lines[d]!.startsWith('---')) d++
    let a = d; while (a < lines.length && lines[a]!.startsWith('+') && !lines[a]!.startsWith('+++')) a++
    const del = lines.slice(i, d), add = lines.slice(d, a)
    if (del.length === add.length && del.length > 0 && del.every((x, k) => squash(x.slice(1)) === squash(add[k]!.slice(1)))) out.push(...add.map((x) => ` ${x.slice(1)}`))
    else out.push(...del, ...add)
    i = a
  }
  return out.join('\n')
}
