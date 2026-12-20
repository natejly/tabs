/** Pure helpers for the reply renderer: table copy formats and GitHub alert parsing. */
export type Grid = string[][]

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export const gridCsv = (g: Grid) => g.map((r) => r.map(csvCell).join(',')).join('\n')
/** First row is the header, as in a markdown table. */
export const gridMarkdown = (g: Grid) => {
  if (!g.length) return ''
  const row = (r: string[]) => `| ${r.map((c) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`
  return [row(g[0]!), row(g[0]!.map(() => '---')), ...g.slice(1).map(row)].join('\n')
}
export const gridHtml = (g: Grid) => {
  const tr = (r: string[], t: string) => `<tr>${r.map((c) => `<${t}>${esc(c)}</${t}>`).join('')}</tr>`
  return g.length ? `<table>\n<thead>${tr(g[0]!, 'th')}</thead>\n<tbody>\n${g.slice(1).map((r) => tr(r, 'td')).join('\n')}\n</tbody>\n</table>` : ''
}
/** Columns padded to equal width, for pasting into chat apps. */
export const gridText = (g: Grid) => {
  const w = g[0]?.map((_, i) => Math.max(...g.map((r) => (r[i] ?? '').length))) ?? []
  return g.map((r) => r.map((c, i) => c.padEnd(w[i] ?? 0)).join('  ').trimEnd()).join('\n')
}

export const ALERTS = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' } as const
export type AlertKind = keyof typeof ALERTS
const ALERT_RE = /^\s*\[!(note|tip|important|warning|caution)\][^\S\n]*\n?/i
/** `> [!NOTE]` as the first text of a blockquote: the kind and the text without the marker. */
export function parseAlert(text: string): { kind: AlertKind; rest: string } | null {
  const m = ALERT_RE.exec(text)
  return m ? { kind: m[1]!.toLowerCase() as AlertKind, rest: text.slice(m[0].length) } : null
}
