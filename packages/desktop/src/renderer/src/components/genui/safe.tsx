import { useEffect, useState } from 'react'
import { api } from '../../api'
import type { CP } from './GenUi'
import { isFileId, isImageType, linkHost, safeLink, show } from './logic'

/** Opens a UI link in the system browser through the same preload bridge widgets use. Returns false when the URL is not allowed. */
export function openSafe(url: unknown): boolean {
  const u = safeLink(url)
  if (!u) return false
  void window.desktop?.openExternal(u).catch(() => {})
  return true
}

export function Link({ p }: CP) {
  const label = show(p.label), url = safeLink(p.url)
  if (!url) return <span className="gu-text">{label}{p.url ? ` (${show(p.url)})` : ''}</span>
  return <span className="gu-linkwrap"><button type="button" className="gu-link" title={url} onClick={() => openSafe(url)}>{label}</button> <span className="gu-host">{linkHost(url)}</span></span>
}

/** Only file-store images, fetched with the app's credentials and shown from an object URL; anything else is the alt text. */
export function Image({ p }: CP) {
  const alt = show(p.alt), id = p.blobId
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!isFileId(id)) return
    let dead = false, made: string | undefined
    setUrl(null); setFailed(false)
    api.file(id)
      .then(async (f) => {
        const type = f.mediaType
        if (f.kind !== 'image' || !f.blobId || !isImageType(type)) throw new Error('not an image')
        const b = await api.bytes(`/api/files/${id}/blob`)
        if (!dead) setUrl((made = URL.createObjectURL(new Blob([b], { type })))) 
      })
      .catch(() => !dead && setFailed(true))
    return () => { dead = true; if (made) URL.revokeObjectURL(made) }
  }, [id])
  if (!isFileId(id) || failed || !url) return <span className="gu-img-ph" role="img" aria-label={alt}>{alt}</span>
  return <img className="gu-img" src={url} alt={alt} />
}
