import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../../../../../shared/i18n'

/**
 * Markdown the rich editor cannot round trip (html, front matter, footnotes, math, mermaid, odd syntax), shown as its source in a quiet mono
 * with no label or frame. A click edits it in place in a textarea set in the same type, and blur or Esc closes it. Emptying it deletes the block.
 */
export function RawBlockView({ node, updateAttributes, deleteNode, editor, getPos }: NodeViewProps) {
  const source = String(node.attrs.source ?? '')
  const [editing, setEditing] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = `${a.scrollHeight}px` } }, [editing, source])
  useEffect(() => { if (editing) { const a = area.current; a?.focus(); a?.setSelectionRange(a.value.length, a.value.length) } }, [editing])
  const done = (refocus: boolean) => {
    if (!source.trim()) { deleteNode(); return }
    setEditing(false)
    if (refocus) { const p = getPos(); if (typeof p === 'number') editor.chain().focus().setNodeSelection(p).run() }
  }
  return (
    <NodeViewWrapper className={`ip-raw${editing ? ' editing' : ''}`} contentEditable={false}>
      {editing ? (
        <textarea ref={area} className="ip-raw-src" aria-label={t('Source')} spellCheck={false} value={source} rows={1}
          onChange={(e) => updateAttributes({ source: e.target.value })} onBlur={() => done(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(true) } }} />
      ) : (
        <div className="ip-raw-view" role="button" tabIndex={0} aria-label={t('Edit source')}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true) } }}>{source}</div>
      )}
    </NodeViewWrapper>
  )
}
