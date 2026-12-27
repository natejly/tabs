import type { CodeMediaRef } from '@boathouse/protocol'
import { useContext, useEffect, useState, type DragEvent } from 'react'
import { FindTarget } from './FindTarget'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { tabApi } from './api'
import { PageRender } from './PageRender'
import { pageTitle } from './pageTab'
import { lbAttrs, useImage } from './ToolThumbs'
import { t } from '../../../../../shared/i18n'
import { dragChipOut, stageChip } from '../../../lib/chipDrag'

const AUTO_BYTES = 25 * 1024 * 1024
const size = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** A fetched file as an object URL (the session's sign-in is a header, so a plain src cannot load it). Only while `on`. */
function useBlobUrl(sessionId: string, id: string, on: boolean, tries = 0): { url?: string; err?: string } {
  const [st, setSt] = useState<{ url?: string; err?: string }>({})
  useEffect(() => {
    if (!on) return
    let url: string | undefined, dead = false
    void tabApi.media(sessionId, id).then((b) => { if (dead) return; url = URL.createObjectURL(b); setSt({ url }) }).catch((e) => { if (!dead) setSt({ err: errText(e) }) })
    return () => { dead = true; if (url) URL.revokeObjectURL(url); setSt({}) }
  }, [sessionId, id, on, tries])
  return st
}

/** Drag a file the agent sent out of chat to Finder or another app: staged when the pointer arrives, dragged as the file itself. */
const STAGE_MAX = 1024 ** 3 // past this a copy for each look at the file costs too much: it is saved with Download
const chipKey = (sessionId: string, id: string): string => `${id}-${sessionId}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
export const mediaDrag = (sessionId: string, m: CodeMediaRef) => ({
  draggable: true as const,
  onPointerEnter: () => { if (m.size <= STAGE_MAX) stageChip(chipKey(sessionId, m.id), m.name, { path: tabApi.mediaPath(sessionId, m.id) }) },
  onDragStart: (e: DragEvent) => dragChipOut(e, chipKey(sessionId, m.id), m.name),
})

const save = async (sessionId: string, m: CodeMediaRef, then: (e?: string) => void): Promise<void> => {
  try {
    const url = URL.createObjectURL(await tabApi.media(sessionId, m.id, { name: m.name }))
    const a = document.createElement('a')
    a.href = url; a.download = m.name; document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
    then()
  } catch (e) { then(errText(e)) }
}

function Download({ sessionId, m }: { sessionId: string; m: CodeMediaRef }) {
  const [err, setErr] = useState<string>()
  return <><Button size="sm" variant="ghost" icon="download" aria-label={`Download ${m.name}`} onClick={() => void save(sessionId, m, setErr)}>{t('Download')}</Button>{err && <span className="hint" role="alert">{err}</span>}</>
}

function Image({ sessionId, m }: { sessionId: string; m: CodeMediaRef }) {
  const src = useImage(sessionId, m.id, 'media')
  return (
    <button type="button" className="tl-imgbtn" aria-label={`Open ${m.name}`} {...mediaDrag(sessionId, m)} {...lbAttrs('media', m)}>
      {src ? <img className="tl-img cm-img" src={src} alt={m.name} loading="lazy" data-testid="cm-image" /> : <span className="tl-img wait" role="img" aria-label={`Loading ${m.name}`} />}
    </button>
  )
}

/** Video and audio load at once when small; a big one waits for a click so a 200 MB recording is not pulled just because the chat scrolled past it. */
function Player({ sessionId, m }: { sessionId: string; m: CodeMediaRef }) {
  const [go, setGo] = useState(m.size <= AUTO_BYTES)
  const [n, setN] = useState(0) // Retry: fetch again, or give the element a fresh start
  const { url, err } = useBlobUrl(sessionId, m.id, go, n)
  const [bad, setBad] = useState(false) // the element could not play what was fetched
  return (
    <div className="cm-player" data-testid={`cm-${m.kind}`}>
      {url ? (m.kind === 'video' ? <video key={n} className="cm-video" src={url} controls preload="metadata" aria-label={m.name} onError={() => setBad(true)} /> : <audio key={n} className="cm-audio" src={url} controls preload="metadata" aria-label={m.name} onError={() => setBad(true)} />)
        : <Button size="sm" variant="ghost" icon="play" loading={go && !err} disabled={go && !err} onClick={() => setGo(true)}>{`Load ${m.kind} (${size(m.size)})`}</Button>}
      {err && <span className="hint" role="alert">{err} <Button size="sm" variant="ghost" data-testid="cm-retry" onClick={() => setN((v) => v + 1)}>{t('Retry')}</Button></span>}
      {bad && <span className="hint" role="alert">{t('Could not play this {kind}', { kind: m.kind })} <Button size="sm" variant="ghost" data-testid="cm-retry" onClick={() => { setBad(false); setN((v) => v + 1) }}>{t('Retry')}</Button></span>}
      <span className="cm-meta"><span className="truncate" title={m.name} {...mediaDrag(sessionId, m)}>{m.name}</span> <Download sessionId={sessionId} m={m} /></span>
    </div>
  )
}

/** A PDF, text or any other file: a named card. Nothing opens inline except as a download, so what the agent sent can never run in the app. */
function FileCard({ sessionId, m }: { sessionId: string; m: CodeMediaRef }) {
  const [err, setErr] = useState<string>()
  const open = async () => {
    try { const url = URL.createObjectURL(await tabApi.media(sessionId, m.id)); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60_000) } catch (e) { setErr(errText(e)) }
  }
  return (
    <div className="ct-att-chip cm-file" data-testid="cm-file" data-kind={m.kind} {...mediaDrag(sessionId, m)}>
      <span className="ct-att-ico"><Icon name="file" size={14} /></span>
      <span className="ct-att-name truncate" title={m.name}>{m.name}</span>
      <span className="hint">{size(m.size)}</span>
      {m.kind === 'pdf' && <Button size="sm" variant="ghost" onClick={() => void open()}>{t('Open')}</Button>}
      <Download sessionId={sessionId} m={m} />
      {err && <span className="hint" role="alert">{err}</span>}
    </div>
  )
}

/** What the agent sent the owner on purpose (its send_to_owner tool), drawn as the agent's own message. */
export function MediaRow({ seq, sessionId, items, caption, onOpenPage }: { /** Its place in the thread: find scrolls to it and outlines it (a page's words live in a sandboxed frame, out of reach of the text highlight). */ seq?: number; sessionId: string; items: CodeMediaRef[]; caption?: string; /** Open an html_render page as its own tab; absent = no button. */ onOpenPage?(m: CodeMediaRef): void }) {
  const found = useContext(FindTarget)
  return (
    <div className="cm-row" data-seq={seq} data-found={(seq !== undefined && found === seq) || undefined} data-testid="cm-row" role="group" aria-label={t('Files the agent sent you')}>
      {caption && <p className="ct-text cm-caption">{caption}</p>}
      <div className="cm-items">
        {items.map((m) => m.page ? <PageRender key={m.id} sessionId={sessionId} id={m.id} title={pageTitle(m)} onOpen={onOpenPage && (() => onOpenPage(m))} actions={<Download sessionId={sessionId} m={m} />} /> : m.kind === 'image' ? <Image key={m.id} sessionId={sessionId} m={m} /> : m.kind === 'video' || m.kind === 'audio' ? <Player key={m.id} sessionId={sessionId} m={m} /> : <FileCard key={m.id} sessionId={sessionId} m={m} />)}
      </div>
    </div>
  )
}
