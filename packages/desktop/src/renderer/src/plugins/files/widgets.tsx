import type { FC } from 'react'
import { backgroundClick } from '../../lib/openClick'
import { useState } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { useApp } from '../../context'
import { KIND_ICON, reveal, saveAs } from '../../lib/delivered'
import { displayName, fmtSize } from '../../lib/uploads'
import { Card, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { Button, Tip } from '../../ui'
import { t, tn } from '../../../../shared/i18n'

interface DFile { id: string; name: string; size: number; kind: string; version: number }
const ext = (n: string) => /\.([a-z0-9]{1,5})$/i.exec(n)?.[1]?.toUpperCase() ?? 'FILE'
const SHOWN = 5

/** Files a Bot delivered or a tool wrote: one row per file (click opens it in the side pane), Save as and Reveal on hover or focus. Names are text nodes only. */
function Delivered({ data }: WidgetProps) {
  const { openTab } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const files: DFile[] = Array.isArray(data?.files) ? data.files : []
  const shown = all ? files : files.slice(0, SHOWN)
  const guard = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <Card label={t('Delivered')}>
      <Row><strong className="wg-title">{t('Delivered')}</strong><Meta>{tn(files.length, '{n} file{v2}', '{n} files{v2}', { v2: data?.zipped ? ' (zipped)' : '' })}</Meta></Row>
      {data?.note ? <Row><Meta>{String(data.note)}</Meta></Row> : null}
      {shown.map((f) => (
        <div key={f.id} className="wg-file wg-df">
          <Tip label={displayName(f.name, 200)}><button type="button" className="wg-line wg-df-open" onClick={(e) => openTab({ type: 'file', id: f.id, title: f.name, version: f.version, kind: f.kind }, undefined, backgroundClick(e) ? { focus: false } : undefined)}>
            <Icon name={KIND_ICON[f.kind] ?? 'file'} size={14} />
            <span className="truncate grow wg-name">{displayName(f.name, 60)}</span>
            {f.version> 1 && <span className="wg-chip">v{f.version}</span>}
            <span className="wg-chip">{ext(f.name)}</span>
            <Meta>{fmtSize(f.size)}</Meta>
          </button></Tip>
          <span className="wg-df-sec">
            <Button type="button" aria-label={`Save ${displayName(f.name, 60)} as`} onClick={() => guard(saveAs(f.id))} variant="ghost" size="sm">{t('Save as…')}</Button>
            <Button type="button" aria-label={`Reveal ${displayName(f.name, 60)}`} onClick={() => guard(reveal(f.id))} variant="ghost" size="sm">{t('Reveal')}</Button>
          </span>
        </div>
      ))}
      {files.length > SHOWN && <Row><Button type="button" onClick={() => setAll(!all)} variant="ghost" size="sm">{all ? t('Show fewer') : `+${files.length - SHOWN} more`}</Button></Row>}
      {err && <Row><span className="error-text" role="alert">{err}</span></Row>}
    </Card>
  )
}

// computer.delivered is the type older transcripts hold; the same card.
export const renderers: Record<string, FC<WidgetProps>> = { 'files.delivered': Delivered, 'computer.delivered': Delivered }
