// Tiptap JSON -> mdast, ready for to-markdown. Lenient on unknown nodes: the editor may add node types we haven't seen.
import type { JSONContent } from '@tiptap/core'
import type { MdNode } from './fromMdast'
import type { Style } from './style'

type Mark = { type: string; attrs?: Record<string, unknown> }
interface Run { node: JSONContent; marks: Mark[] }

const same = (a: Mark, b: Mark): boolean => a.type === b.type && JSON.stringify(a.attrs ?? {}) === JSON.stringify(b.attrs ?? {})
const has = (r: Run, m: Mark): boolean => r.marks.some((x) => same(x, m))
// italic outside bold on ties: that is how remark parses `***x***`.
const PRIORITY = ['link', 'italic', 'bold', 'strike']

// `** bold**` isn't strong in markdown: whitespace at the edges of an emphasized span moves outside it.
function emphasis(type: string, children: MdNode[]): MdNode[] {
  const first = children[0], last = children[children.length - 1]
  let pre = '', post = ''
  if (first?.type === 'text') { const m = /^\s+/.exec(first.value!); if (m) { pre = m[0]; first.value = first.value!.slice(pre.length) } }
  if (last?.type === 'text') { const m = /\s+$/.exec(last.value!); if (m) { post = m[0]; last.value = last.value!.slice(0, -post.length) } }
  const kept = children.filter((c) => c.type !== 'text' || c.value)
  const out: MdNode[] = kept.length ? [{ type, children: kept }] : []
  if (pre) out.unshift({ type: 'text', value: pre })
  if (post) out.push({ type: 'text', value: post })
  return out
}

function wrap(m: Mark, children: MdNode[]): MdNode[] {
  switch (m.type) {
    case 'link': return [{ type: 'link', url: String(m.attrs?.href ?? ''), title: (m.attrs?.title as string) || null, children }]
    case 'bold': return emphasis('strong', children)
    case 'italic': return emphasis('emphasis', children)
    case 'strike': return emphasis('delete', children)
    default: return children // unknown mark (underline etc) has no markdown form: keep the text
  }
}

function leaf(r: Run): MdNode | null {
  const n = r.node
  if (n.type === 'hardBreak') return { type: 'break' }
  if (n.type === 'inlineMath') { const f = '$'.repeat(Number(n.attrs?.fence) || 1); return { type: 'html', value: f + String(n.attrs?.value ?? '') + f } } // html prints verbatim: the stringifier would escape the TeX
  if (n.type === 'image') return { type: 'image', url: String(n.attrs?.src ?? ''), alt: (n.attrs?.alt as string) ?? '', title: (n.attrs?.title as string) || null }
  if (r.marks.length === 1 && r.marks[0]!.type === 'code') return { type: 'inlineCode', value: n.text ?? '' }
  return n.text ? { type: 'text', value: n.text } : null
}

// Greedy: wrap the mark that spans the most following runs, so `*a **b** c*` stays one emphasis around a strong.
function nest(runs: Run[]): MdNode[] {
  const out: MdNode[] = []
  let i = 0
  while (i < runs.length) {
    const r = runs[i]!
    const cands = r.marks.filter((m) => m.type !== 'code')
    if (!cands.length) {
      const l = leaf(r)
      if (l) out.push(l)
      i++
      continue
    }
    let best = cands[0]!, bestEnd = i
    for (const m of cands) {
      let j = i
      while (j + 1 < runs.length && has(runs[j + 1]!, m)) j++
      const rank = (x: Mark): number => { const k = PRIORITY.indexOf(x.type); return k < 0 ? 99 : k }
      if (j > bestEnd || (j === bestEnd && rank(m) < rank(best))) { best = m; bestEnd = j }
    }
    const group = runs.slice(i, bestEnd + 1).map((x) => ({ node: x.node, marks: x.marks.filter((k) => !same(k, best)) }))
    out.push(...wrap(best, nest(group)))
    i = bestEnd + 1
  }
  return out
}

function mergeText(content: JSONContent[]): Run[] {
  const runs: Run[] = []
  for (const node of content) {
    const marks = (node.marks ?? []) as Mark[]
    const prev = runs[runs.length - 1]
    if (prev && node.type === 'text' && prev.node.type === 'text' && prev.marks.length === marks.length && prev.marks.every((m) => has({ node, marks }, m))) {
      prev.node = { ...prev.node, text: (prev.node.text ?? '') + (node.text ?? '') }
    } else runs.push({ node, marks })
  }
  return runs
}

export const phrasing = (content: JSONContent[] | undefined): MdNode[] => nest(mergeText(content ?? []))

const textOf = (n: JSONContent): string => n.text ?? (n.content ?? []).map(textOf).join('')

export function toMdast(n: JSONContent, s: Style): MdNode[] {
  const kids = (): MdNode[] => (n.content ?? []).flatMap((c) => toMdast(c, s))
  switch (n.type) {
    case 'paragraph': return [{ type: 'paragraph', children: phrasing(n.content) }]
    case 'heading': return [{ type: 'heading', depth: Math.min(6, Math.max(1, Number(n.attrs?.level) || 1)), children: phrasing(n.content) }]
    case 'blockquote': return [{ type: 'blockquote', children: kids() }]
    case 'horizontalRule': return [{ type: 'thematicBreak' }]
    case 'codeBlock': {
      const info = String(n.attrs?.language ?? '').trim()
      const sp = info.search(/\s/)
      return [{ type: 'code', lang: info ? (sp < 0 ? info : info.slice(0, sp)) : null, meta: sp < 0 ? null : info.slice(sp).trim() || null, value: textOf(n) }]
    }
    case 'image': return [{ type: 'paragraph', children: phrasing([n]) }]
    case 'bulletList': case 'orderedList': case 'taskList': {
      const ordered = n.type === 'orderedList'
      const task = n.type === 'taskList'
      return [{
        type: 'list', ordered, start: ordered ? Number(n.attrs?.start ?? 1) : null, spread: s.loose,
        children: (n.content ?? []).map((it) => ({
          type: 'listItem', spread: s.loose, checked: task ? !!it.attrs?.checked : null,
          children: (it.content ?? []).flatMap((c) => toMdast(c, s)),
        })),
      } as MdNode]
    }
    case 'table': {
      const rows = (n.content ?? []).map((r) => ({
        type: 'tableRow',
        children: (r.content ?? []).map((c) => ({ type: 'tableCell', children: phrasing((c.content ?? []).flatMap((p, i) => (i ? [{ type: 'text', text: ' ' }, ...(p.content ?? [])] : (p.content ?? [])))) })),
      }))
      const width = rows[0]?.children.length ?? 0
      const align = Array.from({ length: width }, (_, i) => s.aligns[i] ?? null)
      return [{ type: 'table', align, children: rows } as MdNode]
    }
    case 'blockMath': return [{ type: 'html', value: `$$\n${String(n.attrs?.value ?? '')}${n.attrs?.value ? '\n' : ''}$$` }]
    case 'rawBlock': return [{ type: 'html', value: String(n.attrs?.source ?? '') }]
    default: return kids()
  }
}
