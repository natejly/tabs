import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { Button, Skeleton } from '../../ui'
import { OfficeView } from './OfficeView'
import type { OfficeKind } from './types'
import { t } from '../../../../shared/i18n'
import '../../components/quicklook.css'

const PdfView = lazy(() => import('../docs/PdfView'))

const kindOf = (name: string): OfficeKind => (/\.xlsx$/i.test(name) ? 'xlsx' : /\.pptx$/i.test(name) ? 'pptx' : 'docx')

/** Quick Look body for a modern Office file: the read-only viewer, scrollable, in the preview panel (no side split). */
export function OfficeQuick({ id, name }: { id: string; name: string }) {
  const load = useCallback(() => api.bytes(`/api/files/${id}/blob`), [id])
  const pdf = useCallback(() => api.bytes(`/api/files/${id}/pdf`), [id])
  return <div className="ql-office" aria-label={`Preview of ${name}`}><OfficeView kind={kindOf(name)} name={name} load={load} pdf={pdf} bar={null} /></div>
}

/** Quick Look body for a PDF: its pages, scrollable, with the text the server read so Find works. */
export function PdfQuick({ id, name }: { id: string; name: string }) {
  const [text, setText] = useState('')
  const load = useCallback(() => api.bytes(`/api/files/${id}/blob`), [id])
  useEffect(() => { let dead = false; void api.file(id).then((f) => { if (!dead) setText(f.text) }).catch(() => {}); return () => { dead = true } }, [id])
  return <div className="ql-office" aria-label={`Preview of ${name}`}><Suspense fallback={<Skeleton lines={6} />}><PdfView load={load} text={text} /></Suspense></div>
}

/** Quick Look body for a legacy file (doc, xls, ppt, rtf, OpenDocument): LibreOffice's PDF when the machine has it, else a plain way out. */
export function LegacyQuick({ id, name }: { id: string; name: string }) {
  const [state, setState] = useState<'wait' | 'ok' | 'none'>('wait')
  const [note, setNote] = useState('')
  const load = useCallback(() => api.bytes(`/api/files/${id}/pdf`), [id])
  useEffect(() => {
    let dead = false
    setState('wait')
    api.officeInfo().then((i) => { if (!dead) setState(i.soffice ? 'ok' : 'none') }).catch(() => { if (!dead) setState('none') })
    return () => { dead = true }
  }, [id])
  const open = async () => {
    try {
      const r = await window.desktop.openOfficeCopy?.(name, new Uint8Array(await api.bytes(`/api/files/${id}/blob`)))
      if (r && 'error' in r) setNote(r.error)
    } catch (e) { setNote(errText(e)) }
  }
  if (state === 'wait') return <Skeleton lines={6} />
  if (state === 'none') return (
    <div className="ql-none" role="status">
      <span>{t('Preview needs LibreOffice, which is not installed on this machine.')}</span>
      <Button type="button" onClick={() => void open()}>{t('Open in default app')}</Button>
      {note && <span className="error-text">{note}</span>}
    </div>
  )
  return <div className="ql-office" aria-label={`Preview of ${name}`}><Suspense fallback={<Skeleton lines={6} />}><PdfView load={load} text="" /></Suspense></div>
}
