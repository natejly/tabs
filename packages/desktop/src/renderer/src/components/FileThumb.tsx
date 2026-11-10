import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { kindIcon, thumbMode } from '../lib/thumb'
import { Icon } from './icons'

const cache = new Map<string, string | null>() // object URL per type:id:version; null = the server has none
const inflight = new Map<string, Promise<string | null>>()
/** One fetch per type:id:version however many cards ask; the object URL is cached for the session. */
export function thumbUrl(type: string, id: string, version?: number): Promise<string | null> {
  const key = `${type}:${id}:${version ?? ''}`
  if (cache.has(key)) return Promise.resolve(cache.get(key)!)
  let p = inflight.get(key)
  if (!p) { p = api.thumb(type, id, version).then((b) => URL.createObjectURL(b), () => null).then((u) => { cache.set(key, u); inflight.delete(key); return u }); inflight.set(key, p) }
  return p
}
const tag = (type: string, kind?: string, title = '') => (type === 'canvas' ? 'canvas' : type === 'doc' ? 'doc' : (kind === 'other' ? title.split('.').pop() ?? '' : kind ?? '').slice(0, 4))

/** A small picture of the item from the server's thumbnail route, fetched once it scrolls into view. Shimmer while loading; the type icon (or opening text) when there is none. */
export function FileThumb({ preview, title, kind, id, type = 'file', version, large }: { preview?: string; title: string; kind?: string; id?: string; type?: 'file' | 'attachment' | 'canvas' | 'doc'; version?: number; large?: boolean }) {
  const key = id ? `${type}:${id}:${version ?? ''}` : ''
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null | undefined>(cache.get(key)) // undefined = not asked yet
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    setUrl(cache.get(key))
    const el = ref.current
    if (!key || cache.has(key) || !el) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } })
    io.observe(el)
    return () => io.disconnect()
  }, [key])
  useEffect(() => {
    if (!seen || !id || cache.has(key)) return
    let dead = false
    thumbUrl(type, id, version).then((u) => { if (!dead) setUrl(u) })
    return () => { dead = true }
  }, [seen, key, id, type, version])
  const mode = thumbMode(kind)
  return (
    <span ref={ref} className={`file-thumb${large ? ' large' : ''}`} aria-hidden="true" title={title}>
      {url ? <img src={url} alt="" loading="lazy" onError={() => setUrl(null)} />
        : id && url === undefined ? <span className="skeleton file-thumb-wait" />
        : mode === 'text' && preview ? <span className="file-thumb-text">{preview}</span>
        : <span className="file-thumb-icon"><Icon name={type === 'file' || type === 'attachment' ? kindIcon(kind) : 'file'} size={14} /></span>}
      <small className="file-thumb-tag">{tag(type, kind, title)}</small>
    </span>
  )
}
