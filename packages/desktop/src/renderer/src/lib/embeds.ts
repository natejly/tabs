import { isHtmlName } from './uploads'

/** An html file or canvas of the doc owner's library that a markdown doc can embed. */
export type EmbedRef = { id: string; type: 'file' | 'canvas'; name: string; path?: string; version: number }

const WIKI = /!\[\[([^\][|\n<>]+)(?:\|[^\][\n]*)?\]\]/g
/** `![[route.html]]` becomes `![route.html](<route.html>)`; fenced and inline code are left alone. */
export function prepEmbeds(text: string): string {
  if (!text.includes('![[')) return text
  let fence = ''
  return text.split('\n').map((l) => {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(l)
    if (fence) { if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && !m[2]!.trim()) fence = ''; return l }
    if (m) { fence = m[1]!; return l }
    return l.split(/(`+[^`]*`+)/).map((s, i) => (i % 2 ? s : s.replace(WIKI, (a, n: string) => (isHtmlName(n.trim()) ? `![${n.trim()}](<${n.trim()}>)` : a)))).join('')
  }).join('\n')
}

/** An image src that names a library html file or canvas (not a URL). */
export const isEmbedSrc = (src: string): boolean => !/^[a-z][a-z0-9+.-]*:/i.test(src) && isHtmlName(src)

/** Names of the html embeds a doc asks for (code is not excluded: the extra lookups only go unused). */
export const embedNames = (text: string): string[] => [...new Set([
  ...[...text.matchAll(WIKI)].map((m) => m[1]!.trim()),
  ...[...text.matchAll(/!\[[^\]]*\]\(<?([^)>\n]+?)>?\)/g)].map((m) => m[1]!.trim()),
].filter(isEmbedSrc))]

/** A fenced block `html preview` is a live preview; plain `html` stays code. */
export const isHtmlPreview = (lang: string, meta?: string): boolean => lang === 'html' && /(^|\s)preview(\s|$)/.test(meta ?? '')

/** Library name or path, case-insensitive; canvases also match by title with or without `.html`. */
export function resolveEmbed(name: string, items: EmbedRef[]): EmbedRef | null {
  const n = name.trim().replace(/^\.?\//, '').toLowerCase()
  const bare = (s: string) => s.toLowerCase().replace(/\.html?$/, '')
  return items.find((i) => i.type === 'file' && (i.path ?? i.name).toLowerCase() === n)
    ?? items.find((i) => i.type === 'file' && i.name.toLowerCase() === n)
    ?? items.find((i) => i.type === 'canvas' && bare(i.name) === bare(n)) ?? null
}
