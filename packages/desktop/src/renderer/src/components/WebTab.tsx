import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { setPageContext } from '../lib/pageContext'
import { mainTarget, threadsOf } from '../lib/threads'
import { type TabViewProps } from '../lib/tabKinds'
import { botBrowserTab, HAND_LIMIT, HAND_TITLE, LOGIN_LABEL, lastWebBot, markHanded, openWebBeside, rememberWebBot, setWebUrl, webUrlOf } from '../lib/webTab'
import { openTab, replaceTab } from '../lib/workbench'
import { askConfirm, Tip } from '../ui'
import { siteOfUrl, webLabel, webTarget, WEB_PARTITION } from '../../../shared/webUrl'
import { Icon } from './icons'

/** The subset of Electron's <webview> element this tab uses. */
interface Webview extends HTMLElement {
  reload(): void; stop(): void; goBack(): void; goForward(): void
  canGoBack(): boolean; canGoForward(): boolean
  getURL(): string; getTitle(): string; getWebContentsId(): number
  loadURL(url: string): Promise<void>
  executeJavaScript(code: string): Promise<unknown>
  findInContents(text: string, o?: { forward?: boolean; findNext?: boolean }): number
  stopFindInPage(a: 'clearSelection'): void
  focus(): void
}

const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/**
 * `web` tab: a normal browser page the owner drives, in an Electron <webview> on its own persistent session (main/web.ts hardens it).
 * "Ask <Bot>" opens that Bot's chat beside it with the address, title and selection as quoted data; "Hand to <Bot>" moves the address to the Bot's own browser.
 * ponytail: driving this same session together with the Bot (CDP into the webview, one shared login) is a later phase; today the Bot gets its own browser.
 */
export function WebTab({ tab, focused, setTitle }: TabViewProps) {
  const { agents, toast } = useApp()
  const wv = useRef<Webview | null>(null)
  const addr = useRef<HTMLInputElement>(null)
  const find = useRef<HTMLInputElement>(null)
  const ready = useRef(false)
  const pending = useRef<string | null>(null)
  const start = useMemo(() => webUrlOf(tab.ref), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [url, setUrl] = useState(start)
  const [text, setText] = useState<string | null>(null) // the address while it is being edited
  const [title, setPageTitle] = useState('')
  const [loading, setLoading] = useState(false)
  const [nav, setNav] = useState({ back: false, fwd: false })
  const [fail, setFail] = useState('')
  const [finding, setFinding] = useState<{ q: string; at: number; n: number } | null>(null)
  const bots = useMemo(() => agents.filter((a) => !a.archived && !a.hidden), [agents])
  const [botId, setBotId] = useState(() => lastWebBot(bots.map((a) => a.id), tab.botId))
  const bot = bots.find((a) => a.id === botId) ?? bots[0]
  const name = bot?.name ?? 'Bot'

  const go = useCallback((u: string) => {
    setFail(''); setLoading(true)
    if (!ready.current) { pending.current = u; return }
    wv.current?.loadURL(u).catch(() => {}) // a refused or failed load shows through did-fail-load
  }, [])
  const sync = useCallback(() => {
    const el = wv.current
    if (!el || !ready.current) return
    try {
      setNav({ back: el.canGoBack(), fwd: el.canGoForward() })
      const u = el.getURL()
      if (u && u !== 'about:blank') { setUrl(u); setWebUrl(tab.ref, u) }
    } catch { /* not attached yet */ }
  }, [tab.ref])

  useEffect(() => {
    const el = wv.current
    if (!el) return
    const on: [string, (e: Event) => void][] = [
      ['dom-ready', () => { ready.current = true; if (pending.current) { const u = pending.current; pending.current = null; el.loadURL(u).catch(() => {}) } sync() }],
      ['did-start-loading', () => setLoading(true)],
      ['did-stop-loading', () => { setLoading(false); sync() }],
      ['did-navigate', sync], ['did-navigate-in-page', sync],
      ['page-title-updated', (e) => { const t = (e as Event & { title: string }).title; setPageTitle(t); setTitle(t || webLabel(el.getURL())) }],
      ['did-fail-load', (e) => { const f = e as Event & { errorCode: number; errorDescription: string; isMainFrame: boolean }; if (f.isMainFrame && f.errorCode !== -3) setFail(f.errorDescription || 'The page failed to load.') }],
      ['found-in-page', (e) => { const r = (e as Event & { result: { activeMatchOrdinal: number; matches: number } }).result; setFinding((f) => (f ? { ...f, at: r.activeMatchOrdinal, n: r.matches } : f)) }],
    ]
    for (const [n, h] of on) el.addEventListener(n, h)
    return () => { for (const [n, h] of on) el.removeEventListener(n, h); ready.current = false }
  }, [sync, setTitle])

  // A link that wanted a new window arrives from main with this page's id: it opens as another Browser tab beside this one.
  useEffect(() => window.desktop.web?.onOpen((e) => {
    if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) openWebBeside(tab.botId, e.url)
  }), [tab.botId])
  useEffect(() => window.desktop.web?.onDownload((e) => { if (focused) toast(e.ok ? `Saved ${e.name} to Downloads` : `Could not save ${e.name}`) }), [focused, toast])
  // Shortcuts the page swallowed (main forwards them) are replayed as ordinary keydowns, so ⌘T, ⌘W and the tab keys work with the page focused.
  useEffect(() => focused ? window.desktop.web?.onKey((k) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, code: k.code, shiftKey: k.shift, metaKey: k.meta, ctrlKey: k.control, bubbles: true, cancelable: true }))
  }) : undefined, [focused])

  const openFind = useCallback(() => { setFinding((f) => f ?? { q: '', at: 0, n: 0 }); setTimeout(() => find.current?.select(), 0) }, [])
  const closeFind = () => { setFinding(null); try { wv.current?.stopFindInPage('clearSelection') } catch { /* gone */ } }
  useEffect(() => {
    if (!focused) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'l') { e.preventDefault(); addr.current?.focus(); addr.current?.select() }
      else if (k === 'r') { e.preventDefault(); try { loading ? wv.current?.stop() : wv.current?.reload() } catch { /* not ready */ } }
      else if (k === 'f') { e.preventDefault(); openFind() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focused, loading, openFind])
  useEffect(() => { if (focused && !start) addr.current?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const t = webTarget(text ?? url)
    if (!t) return
    go(t.url); setText(null); addr.current?.blur()
  }
  const runFind = (q: string, forward = true, next = false) => {
    setFinding((f) => (f ? { ...f, q } : f))
    try { if (q) wv.current?.findInContents(q, { forward, findNext: next }); else wv.current?.stopFindInPage('clearSelection') } catch { /* not ready */ }
  }

  const ask = async () => {
    if (!bot) return
    let selection = ''
    try { selection = String(await wv.current?.executeJavaScript('String(window.getSelection())') ?? '').trim().slice(0, 2000) } catch { /* no page yet */ }
    rememberWebBot(bot.id)
    setPageContext(bot.id, { title: title || webLabel(url), url, ...(selection ? { selection } : {}) })
    const main = mainTarget(threadsOf(bot.id), bot.currentSessionId) // a question to the Bot goes to its Main chat
    openTab({ kind: 'thread', ref: main, botId: bot.id, title: threadsOf(bot.id).find((t) => t.id === main)?.title ?? '' }, { beside: true })
  }
  const hand = async () => {
    if (!bot || !url) return
    const site = siteOfUrl(url)
    const share = { on: true }
    const ok = await askConfirm({
      title: HAND_TITLE(name), confirmLabel: `Hand to ${name}`,
      body: <div className="web-hand">
        <p>{HAND_LIMIT(name)}</p>
        {site && <label className="web-hand-login"><input type="checkbox" defaultChecked onChange={(e) => { share.on = e.target.checked }} /> {LOGIN_LABEL(name, site)}</label>}
        {site && <p className="hint">Only cookies for {site} are copied, kept sealed on this Mac, and never shown to {name}. Remove them any time in Settings, Logins.</p>}
      </div>,
    })
    if (!ok) return
    rememberWebBot(bot.id)
    if (site && share.on) {
      const r = await window.desktop.web!.share(bot.id, url).catch(() => ({ ok: false as const, error: 'The login was not shared.' }))
      if (!r.ok) toast(`${r.error} ${name} opens the page without your login.`)
    }
    const next = botBrowserTab(bot.id, url)
    markHanded(`browser:${next.ref}`, true)
    replaceTab(tab.id, next)
  }

  const secure = url.startsWith('https:')
  return (
    <div className="wb-item web">
      <div className="web-bar" role="toolbar" aria-label="Browser">
        <Tip label="Back"><button type="button" className="btn sm ghost icon" aria-label="Back" disabled={!nav.back} onClick={() => wv.current?.goBack()}><span className="web-flip"><Icon name="chevron" size={14} /></span></button></Tip>
        <Tip label="Forward"><button type="button" className="btn sm ghost icon" aria-label="Forward" disabled={!nav.fwd} onClick={() => wv.current?.goForward()}><Icon name="chevron" size={14} /></button></Tip>
        <Tip label={loading ? 'Stop' : 'Reload'}><button type="button" className="btn sm ghost icon" aria-label={loading ? 'Stop' : 'Reload'} onClick={() => (loading ? wv.current?.stop() : wv.current?.reload())}><Icon name={loading ? 'x' : 'routines'} size={14} /></button></Tip>
        <form className="web-addr" onSubmit={submit}>
          <span className={`web-lock${secure ? ' ok' : ''}`} aria-hidden="true"><Icon name={url ? 'lock' : 'search'} size={12} /></span>
          <input ref={addr} aria-label="Address" placeholder="Search or enter an address" value={text ?? url} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)} onBlur={() => setText(null)} spellCheck={false} autoComplete="off" />
        </form>
        {bot && (
          <div className="web-bot bot-scope" style={botStyleOf(bot)}>
            {bots.length > 1 && <select aria-label="Bot" value={bot.id} onChange={(e) => setBotId(e.target.value)}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
            <button type="button" className="btn sm web-ask" onClick={() => void ask()}>Ask {name}</button>
            <Tip label={`Your logins in this tab don't carry over unless you choose to share them. ${name} opens this address in its own browser.`}><button type="button" className="btn sm web-hand-btn" disabled={!url} onClick={() => void hand()}>Hand to {name}</button></Tip>
          </div>
        )}
      </div>
      <div className={`web-load${loading ? ' on' : ''}`} role="status" aria-label={loading ? 'Loading' : 'Loaded'} />
      {finding && (
        <div className="web-find" role="search">
          <input ref={find} aria-label="Find in page" placeholder="Find in page" value={finding.q} onChange={(e) => runFind(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); runFind(finding.q, !e.shiftKey, true) } else if (e.key === 'Escape') { e.preventDefault(); closeFind() } }} />
          <span className="hint">{finding.q ? `${finding.at} of ${finding.n}` : ''}</span>
          <button type="button" className="btn sm ghost icon" aria-label="Close find" onClick={closeFind}><Icon name="x" size={12} /></button>
        </div>
      )}
      <div className="web-stage">
        {createElement('webview', { ref: wv, partition: WEB_PARTITION, src: start || 'about:blank', className: 'web-view' })}
        {fail && <div className="web-fail" role="alert"><strong>This page did not load</strong><span className="hint">{fail}</span></div>}
      </div>
    </div>
  )
}
