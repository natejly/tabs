// Markdown <-> ProseMirror (Tiptap JSON) for in-place editing. Pure: no DOM, no React.
//
// Fidelity model: every top-level block remembers its exact source (_src), the canonical serialization of its PM form at load (_sig)
// and the raw text after it (_gap). docToMd re-serializes each block; if it equals _sig the block is untouched and _src is emitted
// verbatim, so only edited blocks change bytes. Blocks that can't survive a PM round trip are locked as rawBlock.
import type { JSONContent } from '@tiptap/core'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { remarkPandocMath } from './pandocMath'
import { block, Unsupported, type MdNode } from './fromMdast'
import { toMdast } from './toMdast'
import { detectStyle, print } from './style'

export interface MdMeta { eol: '\n' | '\r\n'; lead: string; trail: string; /** The file was empty: the first thing written ends with a newline, like any text file. */ fresh?: boolean }

export const SOURCE_ATTRS = ['_src', '_sig', '_gap'] as const
export const isRawTypeNode = (n: JSONContent): boolean => n.type === 'rawBlock'

// Stock remark-math keeps `$$` only; a lone `$` is Pandoc-style inline math (pandocMath.ts), so currency is never math.
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath, { singleDollarTextMath: false }).use(remarkPandocMath)

// Inline math keeps its delimiter run (`$` or `$$`) so it prints back the way it was written.
function fences(n: MdNode, text: string): void {
  if (n.type === 'inlineMath') n.fence = /^\$+/.exec(text.slice(n.position!.start.offset))![0].length
  for (const c of n.children ?? []) fences(c, text)
}
const parse = (text: string): MdNode => { const root = parser.parse(text) as unknown as MdNode; fences(root, text); return root }

// mdast with formatting-only differences erased (markers, looseness, positions) for the load-time equivalence check.
function norm(n: MdNode): unknown {
  const o: Record<string, unknown> = { type: n.type }
  switch (n.type) {
    case 'text': case 'inlineCode': case 'html': return { type: n.type, value: n.value }
    case 'inlineMath': return { type: n.type, value: n.value, fence: n.fence ?? 1 }
    case 'math': return { type: n.type, value: n.value, meta: n.meta ?? null }
    case 'heading': o.depth = n.depth; break
    case 'list': o.ordered = !!n.ordered; o.start = n.ordered ? n.start ?? 1 : null; break
    case 'listItem': o.checked = n.checked ?? null; break
    case 'code': o.lang = n.lang ?? null; o.meta = n.meta ?? null; o.value = n.value; return o
    case 'link': o.url = n.url; o.title = n.title ?? null; break
    case 'image': return { type: 'image', url: n.url, title: n.title ?? null, alt: n.alt ?? '' }
    case 'table': o.align = (n.align ?? []).map((a) => a ?? null); break
  }
  const kids: unknown[] = []
  for (const c of n.children ?? []) {
    const k = norm(c) as { type: string; value?: string; children?: unknown[] }
    const prev = kids[kids.length - 1] as { type: string; value?: string } | undefined
    if (k.type === 'text') {
      if (!k.value) continue
      if (prev?.type === 'text') { prev.value += k.value; continue }
      kids.push({ ...k })
      continue
    }
    // Empty paragraphs in items/quotes vanish on reparse ("-" vs "- " + empty paragraph).
    if (k.type === 'paragraph' && !k.children?.length && (n.type === 'listItem' || n.type === 'blockquote')) continue
    kids.push(k)
  }
  if (n.children) o.children = kids
  return o
}

const same = (a: MdNode, b: MdNode): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b))

const FRONT = /^(---|\+\+\+)[ \t]*\n/
/** End offset of a leading `---`/`+++` front matter block (closing line included, newline excluded), or -1. */
function frontMatterEnd(body: string): number {
  const m = FRONT.exec(body)
  if (!m) return -1
  const closers = m[1] === '---' ? ['---', '...'] : ['+++']
  let pos = m[0].length
  while (pos <= body.length) {
    let nl = body.indexOf('\n', pos)
    if (nl < 0) nl = body.length
    const line = body.slice(pos, nl).replace(/[ \t]+$/, '')
    if (closers.includes(line)) return nl
    if (nl === body.length) return -1
    pos = nl + 1
  }
  return -1
}

function rawNode(srcLf: string, srcRaw: string, gap: string): JSONContent {
  return { type: 'rawBlock', attrs: { source: srcLf, _src: srcRaw, _sig: srcLf, _gap: gap } }
}

const dollars = (ns: MdNode[]): number => ns.reduce((c, m) => c + (m.type === 'text' ? (m.value!.match(/\$/g) ?? []).length : dollars(m.children ?? [])), 0)

/** Serialize one top-level node to canonical LF markdown ('' for an empty paragraph). */
function serializeBlock(n: JSONContent): string {
  if (isRawTypeNode(n)) return String(n.attrs?.source ?? '').replace(/\r\n/g, '\n')
  const src = n.attrs?._src as string | null | undefined
  const style = detectStyle(src ? src.replace(/\r\n/g, '\n') : src)
  const nodes = toMdast(n, style)
  // Currency typed in the editor: escape the dollars only when a pair could be read as math, so a lone `$5` stays as typed.
  const esc = dollars(nodes) > 1
  return nodes.map((m) => print({ type: 'root', children: [m] }, style, esc)).join('\n\n')
}

function convertBlock(node: MdNode, srcLf: string, srcRaw: string, gap: string): JSONContent {
  let pm: JSONContent
  try { pm = block(node) } catch (e) {
    if (e instanceof Unsupported) return rawNode(srcLf, srcRaw, gap)
    throw e
  }
  const withSrc: JSONContent = { ...pm, attrs: { ...pm.attrs, _src: srcRaw, _sig: null, _gap: gap } }
  const sig = serializeBlock(withSrc)
  // Canonical text identical to the source: the reparse would just rebuild `node`, so skip the (slow) second parse.
  let ok = sig === srcLf
  if (!ok) try {
    const re = parse(sig).children ?? []
    ok = re.length === 1 && same(re[0]!, node)
  } catch { /* unparseable output: lock */ }
  if (!ok) return rawNode(srcLf, srcRaw, gap)
  withSrc.attrs!._sig = sig
  return withSrc
}

export function mdToDoc(text: string): { doc: JSONContent; meta: MdMeta } {
  const crlf = (text.match(/\r\n/g) ?? []).length
  const bareLf = (text.match(/\n/g) ?? []).length - crlf
  const eol: MdMeta['eol'] = crlf > bareLf ? '\r\n' : '\n'
  const lf = crlf ? text.replace(/\r\n/g, '\n') : text
  // lf offset -> raw offset, so _src/_gap can be sliced from the original bytes.
  let toRaw: (i: number) => number = (i) => i
  if (crlf) {
    const map = new Int32Array(lf.length + 1)
    for (let ri = 0, li = 0; ri < text.length; ri++, li++) {
      map[li] = ri
      if (text.charCodeAt(ri) === 13 && text.charCodeAt(ri + 1) === 10) ri++
    }
    map[lf.length] = text.length
    toRaw = (i) => map[i]!
  }

  const bom = lf.startsWith('﻿') ? 1 : 0
  const ranges: { node: MdNode | null; start: number; end: number }[] = []
  let from = bom
  const fm = frontMatterEnd(lf.slice(bom))
  if (fm >= 0) { ranges.push({ node: null, start: bom, end: bom + fm }); from = bom + fm }
  const root = parse(lf.slice(from))
  for (const c of root.children ?? []) {
    const start = from + c.position!.start.offset, end = from + c.position!.end.offset
    const prev = ranges[ranges.length - 1]
    // A definition pulled out of a setext heading's text leaves two nodes over the same bytes: lock their union.
    if (prev && start < prev.end) { prev.node = null; prev.end = Math.max(prev.end, end); continue }
    ranges.push({ node: c, start, end })
  }

  if (!ranges.length) return { doc: { type: 'doc', content: [{ type: 'paragraph', attrs: { _src: '', _sig: '', _gap: '' } }] }, meta: { eol, lead: text, trail: '', fresh: true } }

  const content: JSONContent[] = ranges.map((r, i) => {
    const rs = toRaw(r.start)
    const re = toRaw(r.end)
    const gap = i + 1 < ranges.length ? text.slice(re, toRaw(ranges[i + 1]!.start)) : ''
    const srcRaw = text.slice(rs, re)
    const srcLf = lf.slice(r.start, r.end)
    return r.node ? convertBlock(r.node, srcLf, srcRaw, gap) : rawNode(srcLf, srcRaw, gap)
  })
  const last = ranges[ranges.length - 1]!
  return { doc: { type: 'doc', content }, meta: { eol, lead: text.slice(0, toRaw(ranges[0]!.start)), trail: text.slice(toRaw(last.end)) } }
}

const toEol = (s: string, eol: MdMeta['eol']): string => (eol === '\r\n' ? s.replace(/\r?\n/g, '\r\n') : s)
const newlines = (s: string): number => (s.match(/\n/g) ?? []).length

export function docToMd(doc: JSONContent, meta: MdMeta): string {
  const parts: { text: string; gap: string | null; orig: boolean }[] = []
  for (const n of doc.content ?? []) {
    const a = n.attrs ?? {}
    const ser = serializeBlock(n)
    if (ser === '') continue // empty paragraph (the editor's trailing blank line, or an emptied block): nothing to write
    const untouched = a._src != null && a._sig != null && ser === a._sig
    parts.push({ text: untouched ? (a._src as string) : toEol(ser, meta.eol), gap: (a._gap as string | null) ?? null, orig: untouched })
  }
  let out = meta.lead
  parts.forEach((p, i) => {
    out += p.text
    const next = parts[i + 1]
    if (!next) return
    // Keep the original gap when it is a blank-line gap; a tight gap ("\n") only between two untouched blocks, otherwise lines could merge.
    const keep = p.gap && (newlines(p.gap) >= 2 || (p.orig && next.orig))
    out += keep ? p.gap : meta.eol + meta.eol
  })
  return out + (meta.fresh && parts.length ? meta.eol : meta.trail)
}
