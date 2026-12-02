import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Markdown } from '../../../components/Markdown'
import { EmbedCtx } from '../../../components/MdEmbed'

const isFront = (s: string) => /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*$/.test(s.trim()) && s.trimStart().startsWith('---')

/**
 * Markdown the rich editor cannot round trip (html, front matter, footnotes, math, mermaid, odd syntax). It shows as the viewer renders it;
 * a click swaps in its raw markdown in a plain textarea, and blur or Esc swaps back. Emptying it deletes the block.
 */
export function RawBlockView({ node, updateAttributes, deleteNode, editor, getPos }: NodeViewProps) {
  const embeds = useContext(EmbedCtx) ?? undefined
  const source = String(node.attrs.source ?? '')
  const [editing, setEditing] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const front = isFront(source)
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
        <div className="ip-raw-edit">
          <span className="hint ip-raw-cap">{front ? 'Front matter' : 'raw markdown'}</span>
          <textarea ref={area} className="ip-raw-src" aria-label="Raw markdown" spellCheck={false} value={source} rows={1}
            onChange={(e) => updateAttributes({ source: e.target.value })} onBlur={() => done(false)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(true) } }} />
        </div>
      ) : (
        <div className={`ip-raw-view${front ? ' front' : ''}`} role="button" tabIndex={0} aria-label={front ? 'Edit front matter' : 'Edit raw markdown block'}
          onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) setEditing(true) }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true) } }}>
          {front ? <span className="hint">Front matter</span> : <Markdown text={source} embeds={embeds} />}
        </div>
      )}
    </NodeViewWrapper>
  )
}
