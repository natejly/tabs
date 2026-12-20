import type { CodeAttachmentRef } from '@boathouse/protocol'
import { createContext, useEffect, useState } from 'react'
import { tabApi } from './api'
import { t } from '../../../../../shared/i18n'

/** The session the rows belong to, for the pictures a tool returned (the transcript provides it). */
export const RowSession = createContext<string | undefined>(undefined)

/** A fetched picture as an object URL that goes with the component (the session's sign-in is a header, so a plain <img src> cannot load it). */
export function useImage(sessionId: string, id: string, kind: 'tool' | 'att' | 'media'): string | undefined {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let url: string | undefined, dead = false
    setSrc(undefined)
    void (kind === 'tool' ? tabApi.toolImage : kind === 'media' ? tabApi.media : tabApi.attachment)(sessionId, id).then((b) => { if (dead) return; url = URL.createObjectURL(b); setSrc(url) }).catch(() => {})
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, [sessionId, id, kind])
  return src
}

/** What the transcript's click handler reads to open the lightbox (Lightbox.tsx collects every `[data-lb]` in the lane, in order). */
export const lbAttrs = (kind: 'tool' | 'att' | 'media', a: Pick<CodeAttachmentRef, 'id' | 'name'>, path?: string) => ({ 'data-lb': kind, 'data-lb-id': a.id, 'data-lb-name': a.name, ...(path ? { 'data-lb-path': path } : {}) })

/** One picture a tool returned: a thumbnail button that opens the lightbox. */
export function ToolThumb({ sessionId, a, path }: { sessionId: string; a: CodeAttachmentRef; path?: string }) {
  const src = useImage(sessionId, a.id, 'tool')
  return (
    <button type="button" className="tl-imgbtn" aria-label={`Preview ${a.name}`} {...lbAttrs('tool', a, path)}>
      {src ? <img className="tl-img" src={src} alt={a.name} loading="lazy" data-testid="tl-thumb" /> : <span className="tl-img wait" role="img" aria-label={`Loading ${a.name}`} data-testid="tl-thumb" />}
    </button>
  )
}
export function ToolThumbs({ sessionId, images, path }: { sessionId?: string; images?: CodeAttachmentRef[]; path?: string }) {
  if (!sessionId || !images?.length) return null
  return <div className="tl-imgs" role="group" aria-label={t('Pictures the tool returned')}>{images.map((a) => <ToolThumb key={a.id} sessionId={sessionId} a={a} path={path} />)}</div>
}
