import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../../../api'
import { canvasTheme } from '../../../lib/canvasTheme'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { tabApi } from './api'
import './tab.css'

/** A page grows with its content up to here, then scrolls in its frame. */
export const PAGE_MAX_H = 560
/** Frames start low and grow: a page without a doctype reports its frame's height as its own, so a tall start would stick. */
const START_H = 60
const NEAR = '600px 0px'
export const pageHeight = (h: number): number => Math.min(PAGE_MAX_H, Math.max(START_H, Math.ceil(h)))
/** Last height per page, so one that was unloaded keeps its place in the transcript. */
const heights = new Map<string, number>()

/** Only pages near the viewport run: each live one is a process's worth of the agent's scripts. */
function useNear(always: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(always)
  useEffect(() => {
    const el = ref.current
    if (always || !el || typeof IntersectionObserver === 'undefined') return setNear(true)
    const io = new IntersectionObserver((es) => setNear(es[es.length - 1]!.isIntersecting), { root: el.closest('.ct-scroll'), rootMargin: NEAR })
    io.observe(el)
    return () => io.disconnect()
  }, [always])
  return { ref, near }
}

/**
 * The page is the agent's, so untrusted: it runs from main's canvas scheme like an ```html preview block (no network, its own opaque origin) in a frame
 * that may only run scripts. Nothing it posts is acted on but its height.
 */
function Frame({ sessionId, id, title, fill, onGone }: { sessionId: string; id: string; title: string; fill?: boolean; onGone(): void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [src, setSrc] = useState<string>()
  const [fail, setFail] = useState(false)
  const [n, setN] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [h, setH] = useState(() => heights.get(id) ?? START_H)
  const [scheme, setScheme] = useState<'dark' | 'light'>()
  useEffect(() => {
    let dead = false
    setSrc(undefined); setFail(false); setLoaded(false)
    void (async () => {
      const url = await window.desktop.canvasSnippet?.(await (await tabApi.media(sessionId, id)).text())
      if (!url) throw new Error('no sandbox')
      if (!dead) setSrc(url)
    })().catch((e) => {
      if (dead) return
      if (e instanceof ApiError && e.status === 404) onGone()
      else setFail(true)
    })
    return () => { dead = true }
  }, [sessionId, id, n]) // eslint-disable-line react-hooks/exhaustive-deps -- onGone is a state setter
  useEffect(() => {
    const el = frame.current
    if (!el) return
    // The theme where the frame sits: a coding session may have its own.
    const send = () => {
      const cs = getComputedStyle(el)
      const theme = canvasTheme((v) => cs.getPropertyValue(v), el.closest<HTMLElement>('[data-theme]')?.dataset.theme === 'dark')
      setScheme(theme.scheme)
      el.contentWindow?.postMessage({ t: 'canvas-theme', ...theme, ...(fill ? {} : { inplace: true }) }, '*')
    }
    const onLoad = () => { send(); setLoaded(true) }
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { t?: unknown; h?: unknown } | null
      if (e.source !== el.contentWindow || d?.t !== 'canvas-height' || typeof d.h !== 'number' || !Number.isFinite(d.h)) return
      const next = pageHeight(d.h)
      heights.set(id, next); setH(next)
    }
    const mo = new MutationObserver(send)
    for (let a: HTMLElement | null = el.parentElement; a; a = a.parentElement) mo.observe(a, { attributes: true, attributeFilter: ['data-theme', 'data-theme-id', 'style'] })
    send()
    el.addEventListener('load', onLoad)
    window.addEventListener('message', onMsg)
    return () => { mo.disconnect(); el.removeEventListener('load', onLoad); window.removeEventListener('message', onMsg) }
  }, [src, id, fill])
  if (fail) return <p className="hint cm-page-note" role="alert">{t('Could not load this page.')} <Button size="sm" variant="ghost" onClick={() => setN((v) => v + 1)}>{t('Retry')}</Button></p>
  // Hidden until loaded: before the theme arrives a dark app would flash the page white.
  return src ? <iframe ref={frame} title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" src={src} style={{ height: fill ? '100%' : h, colorScheme: scheme, opacity: loaded ? 1 : 0 }} />
    : <div style={{ height: fill ? '100%' : h }} />
}

/** An html_render page: in the transcript a card that fits its content; `fill` is its own tab. */
export function PageRender({ sessionId, id, title, fill, onOpen, actions }: { sessionId: string; id: string; title: string; fill?: boolean; onOpen?(): void; actions?: ReactNode }) {
  const { ref, near } = useNear(!!fill)
  const [gone, setGone] = useState(false)
  const h = heights.get(id) ?? START_H
  const body = near ? <Frame sessionId={sessionId} id={id} title={title} fill={fill} onGone={() => setGone(true)} /> : <div style={{ height: h }} data-testid="cm-page-idle" />
  // One line, with nothing left to open or download.
  if (gone) return <div ref={ref} className={fill ? 'cm-page-fill' : 'cm-page'} data-testid={fill ? 'cm-page-tab' : 'cm-page'}><p className="hint cm-page-note" data-testid="cm-page-gone">{t('This page is no longer saved.')}</p></div>
  if (fill) return <div className="cm-page-fill" data-testid="cm-page-tab">{body}</div>
  return (
    <div ref={ref} className="canvas-card cm-page" data-testid="cm-page">
      <div className="canvas-card-head">
        <Icon name="panel" size={13} /> <strong className="truncate grow">{title}</strong>
        {actions}
        {onOpen && <Button size="sm" variant="ghost" onClick={onOpen}>{t('Open in tab')}</Button>}
      </div>
      {body}
    </div>
  )
}
