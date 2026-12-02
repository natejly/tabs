import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface FindState { q: string; cur: number }
export const findKey = new PluginKey<FindState>('ipFind')

/** Case-insensitive matches inside single text runs of rich text (raw blocks are left to their own view). Set the query with `tr.setMeta(findKey, { q, cur })`. */
export function findRanges(doc: PMNode, q: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  const needle = q.toLowerCase()
  if (!needle) return out
  doc.descendants((n, pos) => {
    if (n.type.name === 'rawBlock') return false
    if (!n.isText) return true
    const s = n.text!.toLowerCase()
    for (let i = s.indexOf(needle); i >= 0; i = s.indexOf(needle, i + needle.length)) out.push({ from: pos + i, to: pos + i + needle.length })
    return false
  })
  return out
}

export const FindExtension = Extension.create({
  name: 'ipFind',
  addProseMirrorPlugins() {
    return [new Plugin<FindState>({
      key: findKey,
      state: { init: () => ({ q: '', cur: -1 }), apply: (tr, v) => (tr.getMeta(findKey) as FindState | undefined) ?? v },
      props: {
        decorations(state) {
          const s = findKey.getState(state)
          if (!s?.q) return null
          const rs = findRanges(state.doc, s.q)
          return rs.length ? DecorationSet.create(state.doc, rs.map((r, i) => Decoration.inline(r.from, r.to, { class: i === s.cur ? 'ip-find ip-find-cur' : 'ip-find' }))) : null
        },
      },
    })]
  },
})
