import type { WidgetState } from '@tabs/protocol'
import { useMemo, useRef, useState, type FC } from 'react'
import { Icon } from '../components/icons'
import { createActor, type WidgetProps } from './kit'
import { t, localeTag } from '../../../shared/i18n'

export type Renderers = Record<string, FC<WidgetProps>>
const DAY = 86_400_000

export interface FrameEntry {
  entryId: string
  createdAt: number
  body: { type: string; data: unknown; fallback: string; state: WidgetState; note?: string }
}

/** The shared shell of every card: busy and error state, the done/failed note, an "as of" footer, and the plain-text fallback for types this app does not know. */
export function WidgetFrame({ entry, renderers, post, now = Date.now() }: {
  entry: FrameEntry
  renderers: Renderers
  post(entryId: string, action: string, input?: Record<string, unknown>): Promise<unknown>
  now?: number
}) {
  const b = entry.body
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const postRef = useRef(post)
  postRef.current = post
  const act = useMemo(() => createActor((a, i) => postRef.current(entry.entryId, a, i), { busy: setBusy, error: setErr }), [entry.entryId])
  const Render = Object.hasOwn(renderers, b.type) ? renderers[b.type] : undefined
  const label = b.fallback.split('\n')[0]!.slice(0, 120)
  if (!Render) return <div className="wg" role="group" aria-label={label}><div className="wg-card g-card"><span className="wg-fallback pre-wrap">{b.fallback}</span></div></div>
  if ((Render as { hidden?: (d: unknown) => boolean }).hidden?.(b.data)) return null // e.g. an old status line the Bot now says in words
  const old = now - entry.createdAt > DAY
  return (
    <div className={`wg ${b.state}`} data-card-id={(b.data as { id?: string } | null)?.id} role="group" aria-label={label} aria-busy={busy}>
      <fieldset className="wg-body" disabled={busy || (b.state !== 'active' && !(Render as { alwaysEnabled?: boolean }).alwaysEnabled)}>
        <Render data={b.data} state={b.state} note={b.note} createdAt={entry.createdAt} act={act} />
      </fieldset>
      {b.state === 'done' && b.note && !(Render as { ownNote?: (s: string, d: unknown) => boolean }).ownNote?.(b.state, b.data) && <div className="wg-foot done"><Icon name="check" size={13} /> {b.note}</div>}
      {b.state === 'failed' && (b.note || !(Render as { ownFailure?: boolean }).ownFailure) && <div className="wg-foot bad" role="alert">{b.note ?? t('Failed')}</div>}
      {b.state === 'active' && b.note && !err && <div className="wg-foot">{b.note}</div>}
      {err && <div className="wg-foot bad" role="alert">{err}</div>}
      {old && <div className="wg-foot muted">{t('as of {v0}', { v0: new Date(entry.createdAt).toLocaleString(localeTag(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}</div>}
    </div>
  )
}
