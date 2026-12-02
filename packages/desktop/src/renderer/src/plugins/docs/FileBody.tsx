import { useMemo, useRef, useState } from 'react'
import { CHUNK_PX, isBigFile, mdChunks, visibleRange } from '../../lib/fileview'
import { Markdown } from '../../components/Markdown'
import type { Embeds } from '../../components/MdEmbed'

/** Small files render whole. Large ones mount only the chunks in view. */
export function FileBody({ text, markdown, embeds }: { text: string; markdown: boolean; embeds?: Embeds }) {
  if (!isBigFile(text)) {
    return markdown
      ? <div className="viewer-doc"><Markdown text={text} embeds={embeds} /></div>
      : <pre className="viewer-source">{text || '(no extractable text)'}</pre>
  }
  return <Chunked text={text} markdown={markdown} embeds={embeds} />
}

function Chunked({ text, markdown, embeds }: { text: string; markdown: boolean; embeds?: Embeds }) {
  const chunks = useMemo(() => mdChunks(text), [text])
  const ref = useRef<HTMLDivElement>(null)
  const [win, setWin] = useState(() => visibleRange(0, 640, chunks.length))
  const onScroll = () => {
    const el = ref.current
    if (!el) return
    const next = visibleRange(el.scrollTop, el.clientHeight || 640, chunks.length)
    setWin((w) => (w.from === next.from && w.to === next.to ? w : next))
  }
  return (
    <div ref={ref} className="chunk-scroll" onScroll={onScroll}>
      <div style={{ height: chunks.length * CHUNK_PX, position: 'relative' }}>
        <div style={{ position: 'absolute', top: win.from * CHUNK_PX, left: 0, right: 0 }}>
          {chunks.slice(win.from, win.to).map((c, i) => (
            markdown
              ? <div key={win.from + i} className="viewer-doc"><Markdown text={c} embeds={embeds} /></div>
              : <pre key={win.from + i} className="viewer-source">{c}</pre>
          ))}
        </div>
      </div>
    </div>
  )
}
