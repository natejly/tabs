import { useRef, useState, type MutableRefObject } from 'react'
import { Icon } from '../../components/icons'
import { ContextMenu, Tip, type MenuItem } from '../../ui'

/** The viewer's one overflow menu: rare actions live here so the header stays a single thin row. */
export function ViewerMore({ items }: { items: MenuItem[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const wrap = useRef<HTMLSpanElement>(null)
  if (!items.length) return null
  return (
    <span ref={wrap} style={{ display: 'contents' }}>
      <Tip label="Options"><button type="button" className="btn ghost sm icon" aria-label="Viewer options" aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.right - 190, y: r.bottom + 4 }) }}><Icon name="moreH" size={14} /></button></Tip>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => { setAt(null); wrap.current?.querySelector('button')?.focus() }} />}
    </span>
  )
}

/** `host`: the library pane merges these items into its file menu (one ⋯), so nothing renders here. */
export type MenuHost = MutableRefObject<(() => MenuItem[]) | null>
export function ViewerMenu({ items, host }: { items: MenuItem[]; host?: MenuHost }) {
  if (host) { host.current = () => items; return null }
  return <ViewerMore items={items} />
}

export const ViewerClose = ({ onClose }: { onClose(): void }) => (
  <Tip label="Close"><button type="button" className="btn sm ghost icon" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button></Tip>
)
