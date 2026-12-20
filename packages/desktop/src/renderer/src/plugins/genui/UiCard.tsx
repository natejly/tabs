import { useEffect, useRef, useState } from 'react'
import { useApp } from '../../context'
import type { GenUiItem } from '../../api'
import { Icon } from '../../components/icons'
import { GenUi } from './GenUi'
import { GenUiHost } from './GenUiHost'
import { liveUi } from './logic'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Chat card for a `{kind:'artifact', type:'ui'}` entry: the UI inline (scrolls inside), loaded when first scrolled near. */
export function UiCard({ agentId, id, title, version }: { agentId: string; id: string; title: string; version?: number }) {
  const { openInLibrary } = useApp()
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  const [item, setItem] = useState<GenUiItem | null>(null)
  useEffect(() => {
    if (seen || !ref.current) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { rootMargin: '200px' })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen])
  const shown = item?.title ?? title
  return (
    <div className="gu-card-chat" ref={ref}>
      <div className="gu-card-head">
        <Icon name="panel" size={13} /> <strong className="truncate grow">{shown}</strong>
        <span className="tnum">v{item?.version ?? version ?? 1}</span>
        <Button onClick={() => openInLibrary({ type: 'ui', id, title: shown }, agentId)} variant="ghost" size="sm">{t('Open in panel')}</Button>
      </div>
      {item?.tainted && <span className="gu-note">{t('Built from untrusted content')}</span>}
      <div className="gu-card-body">{seen && <GenUiHost id={id} version={version} onItem={setItem} />}</div>
    </div>
  )
}

/** The card for a ui_render call that is still being written: same chrome as UiCard, so the final card replaces it without a jump. */
export function LiveUiCard({ input }: { input: string }) {
  const { title, spec, data } = liveUi(input)
  return (
    <div className="gu-card-chat" aria-busy="true">
      <div className="gu-card-head"><Icon name="panel" size={13} /> <strong className="truncate grow">{title || t('Drawing…')}</strong></div>
      <div className="gu-card-body"><GenUi streaming spec={spec} data={data} /></div>
    </div>
  )
}
