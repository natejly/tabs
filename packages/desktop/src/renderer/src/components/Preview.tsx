import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { fileUrl } from '../lib/canvasUrl'
import { pushedFor } from '../lib/fileview'
import { parsePreviewUrl, previewLabel } from '../../../shared/previewUrl'
import { Icon } from './icons'
import { Tip, Button } from '../ui'
import { useViewActive } from './KeepAlive'
import { t } from '../../../shared/i18n'

/** The subset of Electron's <webview> element this view uses. */
interface Webview extends HTMLElement {
  reload(): void
  goBack(): void
  goForward(): void
  canGoBack(): boolean
  canGoForward(): boolean
  getURL(): string
  loadURL(url: string): Promise<void>
  capturePage(): Promise<{ toDataURL(): string }>
}

type Status = { s: 'loading' } | { s: 'ready' } | { s: 'down' } | { s: 'error'; msg: string }
const WIDTHS = [{ label: '390', w: 390 }, { label: '768', w: 768 }, { get label() { return t('Full') }, w: 0 }] as const
// Chromium net errors for "nothing is listening": refused, reset, closed, timed out, unreachable.
const DOWN = new Set([-100, -101, -102, -118, -109])

/**
 * Preview of something a Bot built. `url`: a server on this Mac, shown in an Electron <webview> (own cookie-less partition, no preload,
 * permissions and downloads refused: see main/preview.ts). `fileId`: a Bot library .html file, shown through the canvas sandbox.
 * Other URLs are refused here; the future browser tab is where they belong. Mounted by the side panel today and the workspace tab strip (kind `preview`) next.
 */
export function Preview({ url, fileId, agentId, title }: { url?: string; fileId?: string; agentId?: string; title?: string }) {
  const parsed = url ? parsePreviewUrl(url) : null
  if (parsed && !parsed.ok) return <div className="preview"><p className="preview-refused" role="alert">{parsed.reason}</p></div>
  return <PreviewBody key={parsed?.ok ? parsed.url : fileId} url={parsed?.ok ? parsed.url : undefined} fileId={fileId} agentId={agentId} title={title} />
}

function PreviewBody({ url, fileId, agentId, title }: { url?: string; fileId?: string; agentId?: string; title?: string }) {
  const { agents, subscribeCanvas, toast } = useApp()
  const wv = useRef<Webview | null>(null)
  const dom = useRef(false)
  const [cur, setCur] = useState(url ?? '')
  const [status, setStatus] = useState<Status>({ s: 'loading' })
  const [nav, setNav] = useState({ back: false, fwd: false })
  const [width, setWidth] = useState<number>(0)
  const [nonce, setNonce] = useState(0)
  const [ask, setAsk] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const bot = agents.find((a) => a.id === agentId)
  const botName = bot?.name ?? 'the Bot'

  const reload = useCallback(() => {
    if (!url) { setNonce((n) => n + 1); return }
    setStatus({ s: 'loading' })
    try { if (dom.current) wv.current?.reload(); else void wv.current?.loadURL(url) } catch { void wv.current?.loadURL(url).catch(() => {}) }
  }, [url])

  // The element is created imperatively-by-attribute: `partition` must be set before `src`, and React would re-navigate on a src prop change.
  useEffect(() => {
    const el = wv.current
    if (!url || !el) return
    const sync = () => { try { setNav({ back: el.canGoBack(), fwd: el.canGoForward() }); setCur(el.getURL() || url) } catch { /* not attached yet */ } }
    const on: [string, (e: Event) => void][] = [
      ['dom-ready', () => { dom.current = true; sync() }],
      ['did-start-loading', () => setStatus((s) => (s.s === 'down' ? s : { s: 'loading' }))],
      ['did-stop-loading', () => { setStatus((s) => (s.s === 'loading' ? { s: 'ready' } : s)); sync() }],
      ['did-navigate', sync],
      ['did-navigate-in-page', sync],
      ['did-fail-load', (e) => {
        const f = e as Event & { errorCode: number; errorDescription: string; isMainFrame: boolean }
        if (!f.isMainFrame || f.errorCode === -3) return // -3: aborted by a newer navigation
        setStatus(DOWN.has(f.errorCode) ? { s: 'down' } : { s: 'error', msg: f.errorDescription || 'The page failed to load.' })
      }],
    ]
    for (const [n, h] of on) el.addEventListener(n, h)
    return () => { for (const [n, h] of on) el.removeEventListener(n, h); dom.current = false }
  }, [url])

  // A server that is not up yet (the Bot is still starting it) is retried until it answers.
  const viewActive = useViewActive()
  useEffect(() => {
    if (status.s !== 'down' || !viewActive) return
    const t = setInterval(() => reload(), 3000)
    return () => clearInterval(t)
  }, [status.s, reload, viewActive])

  // The Bot's run finishing is the cheap "it rebuilt" signal; dev servers with HMR already updated themselves, static ones need this.
  const busy = useRef(false)
  useEffect(() => {
    const working = !!bot && bot.status !== 'idle'
    if (busy.current && !working && status.s !== 'down') reload()
    busy.current = working
  }, [bot?.status]) // eslint-disable-line react-hooks/exhaustive-deps
  // A library file reloads on the Bot's write.
  useEffect(() => (fileId ? subscribeCanvas((m) => { if (pushedFor(m, fileId)) setNonce((n) => n + 1) }) : undefined), [fileId, subscribeCanvas])

  const sendAsk = async () => {
    if (!agentId || ask === null) return
    try {
      let images: { mediaType: string; dataBase64: string }[] | undefined
      if (url && wv.current) {
        try { const d = (await wv.current.capturePage()).toDataURL(); images = [{ mediaType: 'image/png', dataBase64: d.slice(d.indexOf(',') + 1) }] } catch { /* capture refused: send the URL alone */ }
      }
      const what = url ? cur : `the file ${title ?? ''}`.trim()
      await api.sendPrompt(agentId, `About this preview (${what}): ${ask.trim() || 'what do you see here?'}${images ? '' : '\n(No screenshot could be taken.)'}`, images)
      setSent(true); setAsk(null); setTimeout(() => setSent(false), 1500)
    } catch (e) { toast(errText(e)) }
  }

  const status_ = url ? status : { s: 'ready' as const }
  const text = status_.s === 'ready' ? 'Connected' : status_.s === 'loading' ? 'Loading…' : status_.s === 'down' ? 'Server not running. Retrying every few seconds.' : status_.msg
  return (
    <div className="preview">
      <div className="preview-bar" role="toolbar" aria-label={t('Preview')}>
        {url && <>
          <Tip label={t('Back')}><Button type="button" aria-label={t('Back')} disabled={!nav.back} onClick={() => wv.current?.goBack()} variant="ghost" size="sm" className="icon"><span style={{ display: 'flex', transform: 'rotate(180deg)' }}><Icon name="chevron" size={14} /></span></Button></Tip>
          <Tip label={t('Forward')}><Button type="button" aria-label={t('Forward')} disabled={!nav.fwd} onClick={() => wv.current?.goForward()} variant="ghost" size="sm" className="icon"><Icon name="chevron" size={14} /></Button></Tip>
        </>}
        <Tip label={t('Reload')}><Button type="button" aria-label={t('Reload')} onClick={reload} variant="ghost" size="sm" className="icon"><Icon name="routines" size={14} /></Button></Tip>
        <div className="preview-addr truncate" title={url ? cur : title}>{url ? previewLabel(cur) : title ?? t('File preview')}</div>
        <div className="preview-widths" role="group" aria-label={t('Device width')}>
          {WIDTHS.map((x) => <Button key={x.label} type="button" aria-pressed={width === x.w} onClick={() => setWidth(x.w)} variant="ghost" size="sm" className={`${width === x.w ? ' on' : ''}`}>{x.label}</Button>)}
        </div>
        {url && <Tip label={t('Open in browser')}><Button type="button" aria-label={t('Open in browser')} onClick={() => void window.desktop.openExternal(cur).catch(() => {})} variant="ghost" size="sm" className="icon"><Icon name="popout" size={14} /></Button></Tip>}
        {agentId && <Button type="button" aria-expanded={ask !== null} onClick={() => setAsk((a) => (a === null ? '' : null))} size="sm">{sent ? t('Sent') : `Ask ${botName} about this`}</Button>}
      </div>
      {ask !== null && (
        <form className="preview-ask" onSubmit={(e) => { e.preventDefault(); void sendAsk() }}>
          <input autoFocus value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={`What should ${botName} look at?`} aria-label={`Ask ${botName} about this preview`} />
          <Button type="submit" variant="primary" size="sm">{t('Send{v0}', { v0: url ? ' with screenshot' : '' })}</Button>
        </form>
      )}
      <div className={`preview-status ${status_.s}`} role="status"><span className="preview-dot" aria-hidden="true" />{text}</div>
      <div className="preview-stage">
        <div className="preview-device" style={width ? { width, maxWidth: '100%' } : undefined}>
          {url
            ? createElement('webview', { ref: wv, partition: `preview-${(agentId ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'shared'}`, src: url, className: 'preview-view' })
            : <iframe key={nonce} className="preview-view" title={title ?? t('Preview')} sandbox="allow-scripts" src={fileUrl(fileId!, 1 + nonce)} />}
        </div>
        {status_.s === 'down' && <div className="preview-down"><strong>{t('Nothing is listening at {v0}', { v0: previewLabel(url!) })}</strong><span className="hint">{t('Ask {botName} to start the server. This page connects as soon as it is up.', { botName })}</span></div>}
      </div>
    </div>
  )
}
