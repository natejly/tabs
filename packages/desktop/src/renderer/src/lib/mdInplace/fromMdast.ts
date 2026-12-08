// mdast block -> Tiptap JSON. Anything the PM schema can't hold throws Unsupported so the caller locks the whole block raw.
import type { JSONContent } from '@tiptap/core'

export interface MdNode {
  type: string
  children?: MdNode[]
  value?: string
  depth?: number
  ordered?: boolean
  start?: number | null
  checked?: boolean | null
  lang?: string | null
  meta?: string | null
  url?: string
  title?: string | null
  alt?: string | null
  align?: (string | null)[]
  /** inlineMath: how many `$` opened it. */
  fence?: number
  position?: { start: { offset: number }; end: { offset: number } }
}

export class Unsupported extends Error {}
const no = (what: string): never => { throw new Unsupported(what) }

interface Mark { type: string; attrs?: Record<string, unknown> }

const emptyPara = (): JSONContent => ({ type: 'paragraph' })
const withContent = (type: string, content: JSONContent[], attrs?: Record<string, unknown>): JSONContent => {
  const n: JSONContent = { type }
  if (attrs) n.attrs = attrs
  if (content.length) n.content = content
  return n
}

function inline(nodes: MdNode[] | undefined, marks: Mark[], out: JSONContent[]): void {
  for (const n of nodes ?? []) {
    switch (n.type) {
      case 'text':
        if (n.value) out.push(marks.length ? { type: 'text', text: n.value, marks } : { type: 'text', text: n.value })
        break
      case 'strong': inline(n.children, [...marks, { type: 'bold' }], out); break
      case 'emphasis': inline(n.children, [...marks, { type: 'italic' }], out); break
      case 'delete': inline(n.children, [...marks, { type: 'strike' }], out); break
      case 'link': inline(n.children, [...marks, { type: 'link', attrs: { href: n.url, title: n.title ?? null } }], out); break
      case 'inlineCode':
        // Needs sourceAttrsExtension's relaxed `excludes` on the code mark when other marks surround it.
        if (n.value) out.push({ type: 'text', text: n.value, marks: [...marks, { type: 'code' }] })
        break
      case 'break': out.push({ type: 'hardBreak' }); break
      case 'inlineMath': {
        const m: JSONContent = { type: 'inlineMath', attrs: { value: n.value ?? '', fence: n.fence ?? 1 } }
        if (marks.length) m.marks = marks
        out.push(m)
        break
      }
      case 'image': {
        const img: JSONContent = { type: 'image', attrs: { src: n.url, alt: n.alt ?? null, title: n.title ?? null } }
        if (marks.length) img.marks = marks
        out.push(img)
        break
      }
      default: no(n.type)
    }
  }
}

export const inlineOf = (nodes: MdNode[] | undefined): JSONContent[] => { const o: JSONContent[] = []; inline(nodes, [], o); return o }

const blocks = (nodes: MdNode[] | undefined): JSONContent[] => {
  const o = (nodes ?? []).map(block)
  return o.length ? o : [emptyPara()]
}

function item(n: MdNode, task: boolean): JSONContent {
  const kids = n.children ?? []
  if (kids.length && kids[0]!.type !== 'paragraph') no('list item not starting with a paragraph')
  const content = kids.length ? kids.map(block) : [emptyPara()]
  return { type: task ? 'taskItem' : 'listItem', ...(task ? { attrs: { checked: !!n.checked } } : {}), content }
}

export function block(n: MdNode): JSONContent {
  switch (n.type) {
    case 'paragraph': return withContent('paragraph', inlineOf(n.children))
    case 'heading': return withContent('heading', inlineOf(n.children), { level: n.depth })
    case 'blockquote': return { type: 'blockquote', content: blocks(n.children) }
    case 'thematicBreak': return { type: 'horizontalRule' }
    case 'math': if (n.meta) no('math fence meta'); return { type: 'blockMath', attrs: { value: n.value ?? '' } }
    case 'code': {
      if (n.lang === 'mermaid') no('mermaid')
      const info = [n.lang, n.meta].filter(Boolean).join(' ')
      return withContent('codeBlock', n.value ? [{ type: 'text', text: n.value }] : [], { language: info || null })
    }
    case 'list': {
      const items = n.children ?? []
      const checks = items.filter((i) => i.checked === true || i.checked === false).length
      if (checks && (checks !== items.length || n.ordered)) no('mixed or ordered task list')
      if (checks) return { type: 'taskList', content: items.map((i) => item(i, true)) }
      return { type: n.ordered ? 'orderedList' : 'bulletList', ...(n.ordered ? { attrs: { start: n.start ?? 1 } } : {}), content: items.map((i) => item(i, false)) }
    }
    case 'table': {
      const rows = (n.children ?? []).map((r, ri) => ({
        type: 'tableRow',
        content: (r.children ?? []).map((c) => ({ type: ri === 0 ? 'tableHeader' : 'tableCell', content: [withContent('paragraph', inlineOf(c.children))] })),
      }))
      return { type: 'table', content: rows }
    }
    default: return no(n.type)
  }
}
