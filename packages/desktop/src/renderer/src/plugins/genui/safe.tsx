import { useEffect, useState, type ReactNode } from 'react'
import { rich } from '../../lib/i18nRich'
import { api } from '../../api'
import type { CP } from './GenUi'
import { genuiLink } from '@boathouse/protocol'
import { isFileId, isImageType, safeLink, show } from './logic'
import { Button, Tip } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Opens a UI link in the system browser through the same preload bridge widgets use. Returns false when the URL is not allowed. */
export function openSafe(url: unknown): boolean {
  const u = safeLink(url)
  if (!u) return false
  void window.desktop?.openExternal(u).catch(() => {})
  return true
}

/**
 * Click handling for a UI link. A UI built in a tainted turn must be confirmed ("Open <host>?") before anything opens; others open on the click.
 * A streaming (unfinished) UI opens nothing. `ask` is false for a URL the policy refuses.
 */
export function useOpen(ctx: CP['ctx']): { ask(url: unknown): boolean; confirm: ReactNode } {
  const [pending, setPending] = useState<{ href: string; host: string } | null>(null)
  const ask = (url: unknown) => {
    const l = genuiLink(url)
    if (!l) return false
    if (ctx.streaming) return true
    if (ctx.tainted) setPending(l)
    else openSafe(l.href)
    return true
  }
  const confirm = pending && (
    <span className="gu-confirm" role="group" aria-label={t('Confirm link')}>
      <span>{rich('Open <b>{host}</b>?', { b: (c) => <strong>{c}</strong> }, { host: pending.host })}</span>
      <Button type="button" autoFocus onClick={() => { openSafe(pending.href); setPending(null) }} variant="primary" size="sm">{t('Open')}</Button>
      <Button type="button" onClick={() => setPending(null)} variant="ghost" size="sm">{t('Cancel')}</Button>
    </span>
  )
  return { ask, confirm }
}

export function Link({ p, ctx }: CP) {
  const label = show(p.label), l = genuiLink(p.url), o = useOpen(ctx)
  if (!l) return <span className="gu-text">{label}{p.url ? ` (${show(p.url)})` : ''}</span>
  return (
    <span className="gu-linkwrap">
      <Tip label={l.href}><button type="button" className="gu-link" disabled={ctx.streaming} onClick={() => o.ask(l.href)}>{label}</button></Tip> <span className="gu-host">{l.host}</span>
      {o.confirm}
    </span>
  )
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
