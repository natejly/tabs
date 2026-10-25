import { useEffect, useState } from 'react'
import { api } from '../api'
import { imageType, kindIcon, thumbMode } from '../lib/thumb'
import { Icon } from './icons'

/** A small picture of the file: the image itself, a PDF's first page, its opening text, or a type icon. Any failure falls back to the icon. */
export function FileThumb({ preview, title, kind, mediaType, id }: { preview?: string; title: string; kind?: string; mediaType?: string; id?: string }) {
  const mode = thumbMode(kind)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if ((mode !== 'image' && mode !== 'pdf') || !id) return
    let u: string | undefined
    let dead = false
    const show = (b: Blob) => { if (!dead) setUrl((u = URL.createObjectURL(b))) }
    api.bytes(`/api/files/${id}/blob`)
      .then(async (b) => (mode === 'pdf' ? (await import('./viewers/PdfView')).pdfThumb(b) : new Blob([b], { type: imageType(mediaType) })))
      .then(show)
      .catch(() => {})
    return () => { dead = true; if (u) URL.revokeObjectURL(u) }
  }, [mode, id, mediaType])
  return (
    <span className="file-thumb" aria-hidden="true" title={title}>
      {url ? <img src={url} alt="" onError={() => setUrl(null)} />
        : mode === 'text' && preview ? <span className="file-thumb-text">{preview}</span>
        : <span className="file-thumb-icon"><Icon name={kindIcon(kind)} size={14} />{mode === 'icon' || mode === 'pdf' ? <small>{(kind === 'other' ? title.split('.').pop() ?? '' : kind ?? '').slice(0, 4)}</small> : null}</span>}
    </span>
  )
}
