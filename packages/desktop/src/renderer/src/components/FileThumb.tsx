import { useEffect, useState } from 'react'
import { api } from '../api'

/** A small crop of the file: its opening text, or the image itself. */
export function FileThumb({ preview, title, image, id }: { preview?: string; title: string; image?: boolean; id?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!image || !id) return
    let u: string | undefined
    let dead = false
    api.bytes(`/api/files/${id}/blob`).then((b) => { if (!dead) setUrl((u = URL.createObjectURL(new Blob([b])))) }).catch(() => {})
    return () => { dead = true; if (u) URL.revokeObjectURL(u) }
  }, [image, id])
  return (
    <span className="file-thumb" aria-hidden="true" title={title}>
      {url ? <img src={url} alt="" /> : <span className="file-thumb-text">{preview}</span>}
    </span>
  )
}
