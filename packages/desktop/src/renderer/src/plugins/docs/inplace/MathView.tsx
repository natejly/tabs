import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import { t } from '../../../../../shared/i18n'

// KaTeX and its stylesheet load with the first formula, not with the editor.
let katexLoad: Promise<typeof import('katex').default> | undefined
const loadKatex = () => (katexLoad ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([k]) => k.default))

function useKatex(tex: string, display: boolean): string | null {
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    void loadKatex().then((k) => { if (!dead) setHtml(k.renderToString(tex, { displayMode: display, throwOnError: false })) })
    return () => { dead = true }
  }, [tex, display])
  return html
}

/** A formula: rendered by KaTeX, and a click swaps in its TeX to edit (blur or Esc closes). An empty one is removed. */
function MathEditor({ node, updateAttributes, deleteNode, editor, getPos }: NodeViewProps, display: boolean) {
  const value = String(node.attrs.value ?? '')
  const [editing, setEditing] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const html = useKatex(value, display)
  useEffect(() => { if (editing) { const a = field.current; a?.focus(); a?.setSelectionRange(a.value.length, a.value.length) } }, [editing])
  const done = (refocus: boolean) => {
    if (!value.trim()) { deleteNode(); return }
    setEditing(false)
    if (refocus) { const p = getPos(); if (typeof p === 'number') editor.chain().focus().setNodeSelection(p).run() }
  }
  const Tag = display ? 'div' : 'span'
  return (
    <NodeViewWrapper as={Tag} className={`ip-math${display ? ' block' : ''}${editing ? ' editing' : ''}`} contentEditable={false}>
      {editing ? (
        <textarea ref={field} className="ip-raw-src" aria-label={t('Formula')} spellCheck={false} value={value} rows={display ? Math.max(2, value.split('\n').length) : 1}
          onChange={(e) => updateAttributes({ value: e.target.value })} onBlur={() => done(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(true) } }} />
      ) : (
        <Tag className="ip-math-view" role="button" tabIndex={0} aria-label={t('Edit formula')} onClick={() => setEditing(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true) } }}
          {...(html === null ? { children: value } : { dangerouslySetInnerHTML: { __html: html } })} />
      )}
    </NodeViewWrapper>
  )
}

export const InlineMathView = (p: NodeViewProps) => MathEditor(p, false)
export const BlockMathView = (p: NodeViewProps) => MathEditor(p, true)
