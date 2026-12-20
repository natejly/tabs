import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { Icon } from '../../components/icons'
import { ContextMenu, Tip, type MenuItem, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The viewer's one overflow menu: rare actions live here so the header stays a single thin row. */
export function ViewerMore({ items }: { items: MenuItem[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const wrap = useRef<HTMLSpanElement>(null)
  if (!items.length) return null
  return (
    <span ref={wrap} style={{ display: 'contents' }}>
      <Tip label={t('Options')}><Button type="button" aria-label={t('Viewer options')} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.right - 190, y: r.bottom + 4 }) }} variant="ghost" size="sm" className="icon"><Icon name="moreH" size={14} /></Button></Tip>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => { setAt(null); wrap.current?.querySelector('button')?.focus() }} />}
    </span>
  )
}

/** `host`: the library pane merges these items into its file menu (one ⋯), so nothing renders here. */
export type MenuHost = MutableRefObject<(() => MenuItem[]) | null>
export function ViewerMenu({ items, host }: { items: MenuItem[]; host?: MenuHost }) {
  useEffect(() => { if (!host) return; host.current = () => items; return () => { host.current = null } }, [host, items]) // a closed viewer must not leave its items in the next file's menu (also re-set after a StrictMode remount)
  if (host) { host.current = () => items; return null }
  return <ViewerMore items={items} />
}

export const ViewerClose = ({ onClose }: { onClose(): void }) => (
  <Tip label={t('Close')}><Button type="button" aria-label={t('Close')} onClick={onClose} variant="ghost" size="sm" className="icon"><Icon name="x" size={14} /></Button></Tip>
)
