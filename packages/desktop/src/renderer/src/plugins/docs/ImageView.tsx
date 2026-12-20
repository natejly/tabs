import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { Skeleton, Tip } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Fit to pane; click toggles 100%. Bytes become a blob URL (the app never points <img> at the server, which needs a header). */
export default function ImageView({ load, mediaType, name }: { load(): Promise<ArrayBuffer>; mediaType: string; name: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  useEffect(() => {
    let u: string | undefined
    let dead = false
    load().then((b) => { if (!dead) setUrl((u = URL.createObjectURL(new Blob([b], { type: mediaType })))) }).catch((e) => setErr(errText(e)))
    return () => { dead = true; if (u) URL.revokeObjectURL(u) }
  }, [load, mediaType])
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!url) return <Skeleton lines={5} />
  return (
    <div className={`image-view${full ? ' full' : ''}`}>
      <Tip label={full ? t('Click to fit') : t('Click for 100%')}><button type="button" className="img-fit" aria-label={t('Toggle fit')} onClick={() => setFull((v) => !v)}><img src={url} alt={name} /></button></Tip>
    </div>
  )
}
