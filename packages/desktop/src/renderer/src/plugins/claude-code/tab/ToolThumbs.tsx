import type { CodeAttachmentRef } from '@boathouse/protocol'
import { createContext, useEffect, useState } from 'react'
import { tabApi } from './api'

/** The session the rows belong to, for the pictures a tool returned (the transcript provides it). */
export const RowSession = createContext<string | undefined>(undefined)

/** One picture a tool returned, fetched with the session's sign-in into an object URL that goes with the row. */
export function ToolThumb({ sessionId, a }: { sessionId: string; a: CodeAttachmentRef }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let url: string | undefined, dead = false
    void tabApi.toolImage(sessionId, a.id).then((b) => { if (dead) return; url = URL.createObjectURL(b); setSrc(url) }).catch(() => {})
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, [sessionId, a.id])
  return src ? <img className="tl-img" src={src} alt={a.name} data-testid="tl-thumb" /> : <span className="tl-img wait" role="img" aria-label={`Loading ${a.name}`} data-testid="tl-thumb" />
}
export function ToolThumbs({ sessionId, images }: { sessionId?: string; images?: CodeAttachmentRef[] }) {
  if (!sessionId || !images?.length) return null
  return <div className="tl-imgs" role="group" aria-label="Pictures the tool returned">{images.map((a) => <ToolThumb key={a.id} sessionId={sessionId} a={a} />)}</div>
}
