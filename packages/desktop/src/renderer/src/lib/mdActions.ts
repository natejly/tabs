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

export const ALERTS = { insight: 'Insight', note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' } as const
export type AlertKind = keyof typeof ALERTS
const ALERT_RE = /^\s*\[!(insight|note|tip|important|warning|caution)\][^\S\n]*\n?/i
/** `> [!NOTE]` as the first text of a blockquote: the kind and the text without the marker. */
export function parseAlert(text: string): { kind: AlertKind; rest: string } | null {
  const m = ALERT_RE.exec(text)
  return m ? { kind: m[1]!.toLowerCase() as AlertKind, rest: text.slice(m[0].length) } : null
}

/** Claude's "★ Insight ───" fences (backticked or not) become one `> [!INSIGHT]` callout. */
const INSIGHT_RE = /^ {0,3}`?★ Insight[ \t]+─{3,}`?[ \t]*\n([\s\S]*?)\n[ \t]*`?─{3,}`?[ \t]*$/gmu
export const insightToAlert = (src: string): string => (src.includes('★ Insight') ? src.replace(INSIGHT_RE, (_m, body: string) => `> [!INSIGHT]\n${body.split('\n').map((l) => `> ${l}`).join('\n')}`) : src)

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces to dashes. ponytail: no `-1` suffix for repeated headings, add when a reply repeats one. */
export const headingSlug = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-')

/** `boathouse://thread/<botId>/<sessionId>`: a link to a coding session. */
export function parseThreadLink(href?: string): { agentId: string; sessionId: string } | null {
  const m = /^boathouse:\/\/thread\/([^/?#\s]+)\/([^/?#\s]+)\/?$/.exec(href?.trim() ?? '')
  if (!m) return null
  try { return { agentId: decodeURIComponent(m[1]!), sessionId: decodeURIComponent(m[2]!) } } catch { return null }
}

/** `t3-citation://v1/<env>/<thread>/<message>?text=..&comment=..`: a quote of an earlier reply (T3's "Assistant quote" link). */
export function parseCitation(href?: string): { text: string; comment?: string } | null {
  if (!href?.startsWith('t3-citation://v1/') || href.length > 20_000) return null
  try {
    const q = new URL(href).searchParams
    const text = q.get('text')
    return text ? { text, ...(q.get('comment') ? { comment: q.get('comment')! } : {}) } : null
  } catch { return null }
}

export const TEMPLATE_KINDS = { document: 'Document', presentation: 'Presentation', spreadsheet: 'Spreadsheet', site: 'Site', 'google-docs': 'Google Doc', 'google-slides': 'Google Slides', 'google-sheets': 'Google Sheet', image: 'Image', email: 'Email', slack: 'Slack' } as const
export type TemplateKind = keyof typeof TEMPLATE_KINDS
export interface ArtifactTemplate { kind: TemplateKind; name: string; skill: string }
const TEMPLATE_LINE = /^::artifact-template\{([^}\n]*)\}[ \t]*$/
/** One Codex `::artifact-template{artifact_kind="..." display_name=".." skill_directory="/abs" skill_name="artifact-template-x"}` line, or null when it is not a well-formed one. */
export function parseArtifactTemplate(line: string): ArtifactTemplate | null {
  const m = TEMPLATE_LINE.exec(line.trim())
  if (!m) return null
  const a: Record<string, string> = {}
  for (const [, k, v] of m[1]!.matchAll(/([a-z_]+)="([^"]*)"/g)) a[k!] = v!
  const kind = a.artifact_kind as TemplateKind
  if (!(kind in TEMPLATE_KINDS) || !a.display_name?.trim() || !a.skill_directory?.startsWith('/') || a.skill_directory.startsWith('//') || !a.skill_name?.startsWith('artifact-template-')) return null
  return { kind, name: a.display_name.trim(), skill: a.skill_name }
}
/** The source cut at its template lines: markdown strings and template cards, in order (a template line inside a fence is left alone). */
export function splitTemplates(src: string): (string | ArtifactTemplate)[] {
  if (!src.includes('::artifact-template')) return [src]
  const out: (string | ArtifactTemplate)[] = []
  let buf: string[] = [], fence = ''
  for (const line of src.split('\n')) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (f) fence = !fence ? f : f[0] === fence[0] && f.length >= fence.length ? '' : fence
    const t = fence ? null : parseArtifactTemplate(line)
    if (t) { if (buf.length) out.push(buf.join('\n')); buf = []; out.push(t) } else buf.push(line)
  }
  if (buf.length) out.push(buf.join('\n'))
  return out
}
const USE_VERB: Record<TemplateKind, string> = { document: 'a document', presentation: 'a presentation', spreadsheet: 'a spreadsheet', site: 'a Site', 'google-docs': 'a Google Doc', 'google-slides': 'a Google Slides presentation', 'google-sheets': 'a Google Sheet', image: 'an image', email: 'an email', slack: 'a Slack message' }
export const templatePrompt = (t: ArtifactTemplate): string => `${t.kind === 'email' || t.kind === 'slack' ? 'Draft' : 'Create'} ${USE_VERB[t.kind]} using the $${t.skill} template about…`

export type TimeFormat = 'locale' | '12h' | '24h'
/** The time under a reply, in the owner's chosen format. */
export const fmtClock = (at: number, fmt: TimeFormat = 'locale'): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(fmt === 'locale' ? {} : { hour12: fmt === '12h' }) })

/** The table as a PNG: cells drawn on a canvas (nothing from the page is embedded, so the renderer CSP never matters). */
export function gridPng(g: Grid, c: { bg: string; fg: string; line: string; head: string; font: string }): Promise<Blob | null> {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx || !g.length) return Promise.resolve(null)
  const S = 2, PAD = 10, ROW = 28
  ctx.font = `13px ${c.font}`
  const w = g[0]!.map((_, i) => Math.ceil(Math.max(...g.map((r) => ctx.measureText(r[i] ?? '').width))) + PAD * 2)
  const W = w.reduce((a, b) => a + b, 0), H = g.length * ROW
  const cv = ctx.canvas
  cv.width = W * S; cv.height = H * S
  ctx.scale(S, S)
  ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = c.head; ctx.fillRect(0, 0, W, ROW)
  ctx.textBaseline = 'middle'; ctx.strokeStyle = c.line
  g.forEach((r, y) => {
    let x = 0
    ctx.font = `${y === 0 ? '600 ' : ''}13px ${c.font}`; ctx.fillStyle = c.fg
    r.forEach((cell, i) => { ctx.fillText(cell, x + PAD, y * ROW + ROW / 2); x += w[i] ?? 0 })
    ctx.beginPath(); ctx.moveTo(0, (y + 1) * ROW - 0.5); ctx.lineTo(W, (y + 1) * ROW - 0.5); ctx.stroke()
  })
  return new Promise((res) => cv.toBlob(res, 'image/png'))
}

/** A selection (as a cloned fragment) back to Markdown, so a copy out of a reply pastes with its bold, links, code and lists. */
export function fragmentToMarkdown(root: Node): string {
  type Ctx = { list?: 'ul' | 'ol'; depth: number }
  const kids = (n: Node, ctx: Ctx): string => [...n.childNodes].map((c) => walk(c, ctx)).join('')
  const walk = (n: Node, ctx: Ctx): string => {
    if (n.nodeType === 3) return n.textContent ?? ''
    if (n.nodeType !== 1) return ''
    const e = n as Element, tag = e.tagName.toLowerCase()
    if (e.matches('button, .codeblock-head, .md-table-actions, .md-anchor, .sr-only, svg, style')) return ''
    const inner = () => kids(e, ctx)
    switch (tag) {
      case 'strong': case 'b': return `**${inner()}**`
      case 'em': case 'i': return `*${inner()}*`
      case 'del': case 's': return `~~${inner()}~~`
      case 'code': return e.parentElement?.tagName === 'PRE' ? inner() : `\`${inner()}\``
      case 'pre': return `\n\`\`\`${/language-([\w+-]+)/.exec(e.querySelector('code')?.className ?? '')?.[1] ?? ''}\n${(e.textContent ?? '').replace(/\n$/, '')}\n\`\`\`\n\n`
      case 'a': return e.getAttribute('href') ? `[${inner()}](${e.getAttribute('href')})` : inner()
      case 'br': return '\n'
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return `${'#'.repeat(Number(tag[1]))} ${inner().trim()}\n\n`
      case 'p': return `${inner().trim()}\n\n`
      case 'blockquote': return `${inner().trim().split('\n').map((l) => `> ${l}`).join('\n')}\n\n`
      case 'ul': case 'ol': return `${kids(e, { list: tag, depth: ctx.depth + 1 }).replace(/\n+$/, '')}\n${ctx.depth ? '' : '\n'}`
      case 'li': {
        const i = ctx.list === 'ol' ? `${[...(e.parentElement?.children ?? [])].indexOf(e) + 1}.` : '-'
        return `${'  '.repeat(Math.max(0, ctx.depth - 1))}${i} ${inner().trim()}\n`
      }
      case 'table': return `${gridMarkdown([...(e as HTMLTableElement).rows].map((r) => [...r.cells].map((c) => c.textContent ?? '')))}\n\n`
      case 'hr': return '---\n\n'
      default: return inner()
    }
  }
  return kids(root, { depth: 0 }).replace(/\n{3,}/g, '\n\n').trim()
}
