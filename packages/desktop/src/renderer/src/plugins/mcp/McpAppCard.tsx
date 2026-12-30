import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errText, req } from '../../api'
import { useApp } from '../../context'
import { openWebTab } from '../../lib/webTab'
import { LONG_TIMEOUT_MS } from '../../lib/net'
import { Button, Skeleton } from '../../ui'
import type { WidgetProps } from '../../widgets/kit'
import { makeHost, MAX_HEIGHT, MIN_HEIGHT, styleVariables, type Host, type HostContext } from './host'
import { t } from '../../../../shared/i18n'
import './mcpapp.css'
import { localZone } from '../../lib/timeFormat'

interface AppDoc { agentId?: string; title: string; server: string; html: string; csp: string; allow: string; permissions: unknown; toolInput: Record<string, unknown>; toolResult: unknown; tool: { name: string } }

const theme = (): 'light' | 'dark' => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
const context = (frame: HTMLElement | null, tool: string): HostContext => {
  const cs = getComputedStyle(document.documentElement)
  return {
    theme: theme(), styles: { variables: styleVariables((n) => cs.getPropertyValue(n)) }, displayMode: 'inline', availableDisplayModes: ['inline'],
    containerDimensions: { width: Math.round(frame?.clientWidth || 600), maxHeight: MAX_HEIGHT }, platform: 'desktop',
    locale: navigator.language, timeZone: localZone(), toolInfo: { tool: { name: tool } },
  }
}

/**
 * An MCP App view inside the chat. The document is the server's HTML in an opaque-origin frame (no allow-same-origin: it sends no cookies
 * and cannot reach the local API); everything it asks for goes through the owner routes, which only talk to the server that made it.
 */
export function McpAppCard({ data }: WidgetProps) {
  const ref = String(data?.ref ?? '')
  const base = typeof data?.base === 'string' ? data.base : '/api/apps/mcp/app' // a coding session serves its own views from its own routes
  const [doc, setDoc] = useState<AppDoc | null>(null)
  const [err, setErr] = useState('')
  const [height, setHeight] = useState(240)
  const [away, setAway] = useState(false)
  const [closed, setClosed] = useState(false)
  const { selectedId } = useApp()
  const [link, setLink] = useState<string | null>(null) // a link the view asked to open: only the owner's click opens it
  const pendingLink = useRef<((open: boolean) => void) | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const host = useRef<Host | null>(null)
  const loads = useRef(0)

  useEffect(() => {
    let dead = false
    req<AppDoc>('GET', `${base}/${encodeURIComponent(ref)}`).then((d) => { if (!dead) setDoc(d) }, (e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [ref, base])

  const post = useCallback((path: string, body: unknown) => req<unknown>('POST', `${base}/${encodeURIComponent(ref)}/${path}`, body, undefined, false, LONG_TIMEOUT_MS), [ref, base])

  // One host per document. A second `load` means the frame navigated itself elsewhere: the bridge is dropped, never rebound.
  const onLoad = () => {
    if (!doc || ++loads.current > 1) { host.current?.dispose(); host.current = null; setAway(true); return }
    const h = makeHost({
      version: '1.0', sandbox: { csp: undefined, permissions: doc.permissions },
      post: (m) => frame.current?.contentWindow?.postMessage(m, '*'), // the frame's origin is opaque, so '*' is the only target
      context: () => context(frame.current, doc.tool.name),
      callTool: (p) => post('call', p), readResource: (p) => post('read', p),
      openLink: (url) => new Promise<void>((ok, no) => { // one question at a time; the owner's click on the card opens it, in the app's own browser
        const owner = doc.agentId ?? selectedId // the Bot that owns the card, not the one on screen
        if (pendingLink.current || !owner) return no(new Error('The link cannot be opened now.'))
        const done = (open: boolean) => { pendingLink.current = null; setLink(null); if (open) { openWebTab(owner, url); ok() } else no(new Error('The owner did not open the link.')) }
        pendingLink.current = done
        setLink(url)
      }),
      sendMessage: async (text) => { await post('message', { text }) },
      updateModelContext: async (p) => { await post('context', p) },
      onSize: (s) => { if (s.height) setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(s.height)))) },
      onClose: () => setClosed(true),
    })
    h.setToolCall({ input: doc.toolInput, result: doc.toolResult })
    host.current = h
  }

  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.source && e.source === frame.current?.contentWindow) host.current?.receive(e.data) }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [])
  useEffect(() => {
    const mo = new MutationObserver(() => host.current?.updateContext())
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-id', 'style'] })
    return () => mo.disconnect()
  }, [])
  useEffect(() => () => { pendingLink.current?.(false); void host.current?.teardown() }, [])
  const frameProps = useMemo(() => (doc ? { srcDoc: doc.html, allow: doc.allow, csp: doc.csp } : null), [doc])

  if (err) return <div className="wg-card mcpapp g-card"><span className="wg-fallback">{t('This app view is not available: {err}', { err })}</span></div>
  if (!doc || !frameProps) return <div className="wg-card mcpapp g-card" aria-busy="true"><Skeleton lines={3} /></div>
  if (closed) return <div className="wg-card mcpapp g-card"><span className="wg-fallback">{t('{title} was closed by the app.', { title: doc.title })}</span></div>
  return (
    <div className="wg-card mcpapp g-card">
      <div className="mcpapp-head"><span className="wg-title">{doc.title}</span><span className="mcpapp-from">{t('App view from {server}', { server: doc.server })}</span></div>
      {link && (
        <div className="mcpapp-link" role="group" aria-label={t('Open link')}>
          <span className="mcpapp-url">{t('{server} wants to open {url}', { server: doc.server, url: link })}</span>
          <Button size="sm" variant="primary" onClick={() => pendingLink.current?.(true)}>{t('Open')}</Button>
          <Button size="sm" variant="secondary" onClick={() => pendingLink.current?.(false)}>{t('Not now')}</Button>
        </div>
      )}
      {away
        ? <span className="wg-fallback">{t('The app tried to navigate away, so its view was stopped.')}</span>
        : <iframe ref={frame} className="mcpapp-frame" title={doc.title} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" style={{ height }} onLoad={onLoad} {...frameProps} />}
    </div>
  )
}
McpAppCard.alwaysEnabled = true
