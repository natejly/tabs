import { createElement, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ChromeWebShare } from '@boathouse/protocol'
import { api, errText } from '../api'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { pageFromTab, registerWebView } from '../lib/pageAttach'
import { setPageContext } from '../lib/pageContext'
import { mainTarget, threadsOf } from '../lib/threads'
import { type TabViewProps } from '../lib/tabKinds'
import { formatRelative } from '../lib/format'
import { botBrowserTab, canShareLogin, HAND_LIMIT, HAND_LINES, HAND_TITLE, LOGIN_HINT, LOGIN_LABEL, lastWebBot, markHanded, openWebBeside, rememberWebBot, SENSITIVE_REASON, setWebUrl, SHARE_NOTE, sharedLabel, webUrlOf } from '../lib/webTab'
import { openTab, replaceTab } from '../lib/workbench'
import { Avatar, Tip } from '../ui'
import { siteOfUrl, webLabel, webTarget, WEB_PARTITION } from '../../../shared/webUrl'
import { Icon } from './icons'

/** Closes a popover on Escape or a press outside `ref`. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [open, ref, close])
}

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
  const { agents, toast, navigate } = useApp()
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
  const pickBot = (id: string) => { setBotId(id); rememberWebBot(id) }
  const [sheet, setSheet] = useState(false) // the hand-over sheet
  const [shareOn, setShareOn] = useState(true) // its login checkbox
  const [pop, setPop] = useState(false) // the "Shared with" popover
  const [shared, setShared] = useState<ChromeWebShare[]>([])
  const popRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const site = siteOfUrl(url)
  const closePop = useCallback(() => setPop(false), [])
  const closeSheet = useCallback(() => setSheet(false), [])
  useDismiss(pop, popRef, closePop)
  useDismiss(sheet, sheetRef, closeSheet)
  const loadShared = useCallback(() => {
    if (!site) { setShared([]); return }
    api.chromeWebShared(site).then(setShared).catch(() => setShared([])) // no badge when the lookup fails
  }, [site])
  useEffect(() => { loadShared() }, [loadShared])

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

  useEffect(() => registerWebView(tab.id, () => (ready.current && wv.current ? wv.current.getWebContentsId() : null)), [tab.id]) // so a chat can attach this page (lib/pageAttach.ts)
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
    rememberWebBot(bot.id)
    const page = await pageFromTab(tab.id) // title, address, selection and (switchable on the chip) the page text
    setPageContext(bot.id, page ?? { title: title || webLabel(url), url })
    const main = mainTarget(threadsOf(bot.id), bot.currentSessionId) // a question to the Bot goes to its Main chat
    openTab({ kind: 'thread', ref: main, botId: bot.id, title: threadsOf(bot.id).find((t) => t.id === main)?.title ?? '' }, { beside: true })
  }
  const openHand = () => { setShareOn(true); setPop(false); setSheet(true) }
  const hand = async () => {
    if (!bot || !url) return
    setSheet(false)
    rememberWebBot(bot.id)
    if (site && shareOn && canShareLogin(site)) {
      const r = await window.desktop.web!.share(bot.id, url).catch(() => ({ ok: false as const, error: 'The login was not shared.' }))
      if (!r.ok) toast(`${r.error} ${name} opens the page without your login.`)
    }
    const next = botBrowserTab(bot.id, url)
    markHanded(`browser:${next.ref}`, true)
    replaceTab(tab.id, next)
  }
  const stopSharing = async (g: ChromeWebShare) => {
    try { await api.chromeRevoke(g.id); toast(`${g.agentName} no longer has your login for ${g.site}`) } catch (e) { toast(errText(e)) }
    loadShared()
    setPop(false)
  }
  const label = sharedLabel(shared, bot?.id)
  const canLogin = canShareLogin(site)

  const secure = url.startsWith('https:')
  const shown = (() => { try { const u = new URL(url); return { host: u.host.replace(/^www\./, ''), rest: `${u.pathname === '/' ? '' : u.pathname}${u.search}` } } catch { return { host: url, rest: '' } } })()
  const editing = text !== null || !url
  const beginEdit = () => { setText(url); setTimeout(() => { addr.current?.focus(); addr.current?.select() }, 0) }
  return (
    <div className="wb-item web">
      <div className="web-bar" role="toolbar" aria-label="Browser">
        <Tip label="Back"><button type="button" className="btn sm ghost icon" aria-label="Back" disabled={!nav.back} onClick={() => wv.current?.goBack()}><span className="web-flip"><Icon name="chevron" size={14} /></span></button></Tip>
        <Tip label="Forward"><button type="button" className="btn sm ghost icon" aria-label="Forward" disabled={!nav.fwd} onClick={() => wv.current?.goForward()}><Icon name="chevron" size={14} /></button></Tip>
        <Tip label={loading ? 'Stop' : 'Reload'}><button type="button" className="btn sm ghost icon" aria-label={loading ? 'Stop' : 'Reload'} onClick={() => (loading ? wv.current?.stop() : wv.current?.reload())}><Icon name={loading ? 'x' : 'routines'} size={14} /></button></Tip>
        <form className="web-addr" onSubmit={submit}>
          <span className={`web-lock${secure ? ' ok' : ''}`} aria-hidden="true"><Icon name={url ? 'lock' : 'search'} size={12} /></span>
          {editing
            ? <input ref={addr} aria-label="Address" placeholder="Search or enter an address" value={text ?? url} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)} onBlur={() => setText(null)} spellCheck={false} autoComplete="off" />
            : <button type="button" className="web-addr-show truncate" aria-label={`Address: ${url}`} title={url} onClick={beginEdit}><strong>{shown.host}</strong><span>{shown.rest}</span></button>}
          {label && !editing && (
            <div className="web-share-wrap" ref={popRef}>
              <button type="button" className="web-share" aria-label={`${label}, details`} aria-expanded={pop} onClick={() => setPop((v) => !v)}>
                <span className="web-share-dot" aria-hidden="true" />{label}
              </button>
              {pop && (
                <div className="web-pop" role="dialog" aria-label="Shared login">
                  {shared.map((g) => (
                    <div key={g.id} className="web-pop-row bot-scope" style={botStyleOf(agents.find((a) => a.id === g.agentId))}>
                      <div className="web-pop-t"><span className="web-share-dot" aria-hidden="true" />{g.agentName} can use your login for {g.site}</div>
                      <div className="web-pop-s">Shared {formatRelative(g.importedAt, Date.now())}. {SHARE_NOTE(g.agentName)}</div>
                      <button type="button" className="btn sm" onClick={() => void stopSharing(g)}>Stop sharing</button>
                    </div>
                  ))}
                  <button type="button" className="web-pop-link" onClick={() => { setPop(false); navigate('settings:privacy') }}>Manage in Settings, Logins</button>
                </div>
              )}
            </div>
          )}
        </form>
        <Tip label="Find in page"><button type="button" className={`btn sm ghost icon${finding ? ' on' : ''}`} aria-label="Find in page" aria-pressed={!!finding} onClick={() => (finding ? closeFind() : openFind())}><Icon name="search" size={14} /></button></Tip>
        {bot && (
          <div className="web-bot bot-scope" style={botStyleOf(bot)}>
            <button type="button" className="btn sm web-ask" onClick={() => void ask()}>Ask {name}</button>
            <div className="web-split">
              <Tip label={`Your logins in this tab don't carry over unless you choose to share them. ${name} opens this address in its own browser.`}><button type="button" className={`btn sm web-hand-btn${bots.length > 1 ? '' : ' solo'}`} aria-label={`Hand this tab to ${name}`} aria-expanded={sheet} disabled={!url} onClick={openHand}>Hand to {name}</button></Tip>
              {bots.length > 1 && (
                // ponytail: a native select laid over the caret, so the owner's Bots are a real select; swap for a listbox with characters if the names alone are not enough.
                <span className="web-caret" title="Choose which Bot to work with">
                  <Icon name="chevron" size={12} />
                  <select aria-label="Choose which Bot to work with" value={bot.id} onChange={(e) => pickBot(e.target.value)}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
                </span>
              )}
            </div>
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
      {sheet && bot && (
        // A sheet on this tab, not a modal over the app: the rest of the window stays usable, Esc or a click elsewhere closes it.
        <div ref={sheetRef} className="web-sheet bot-scope" style={botStyleOf(bot)} role="dialog" aria-label={HAND_TITLE(name)}>
          <div className="web-sheet-head"><Avatar agent={bot} size={36} /><div className="web-sheet-title">{HAND_TITLE(name)}</div></div>
          <p>{HAND_LIMIT(name)}</p>
          <ul className="web-sheet-lines">{HAND_LINES(name).map((l) => <li key={l}>{l}</li>)}</ul>
          {site && (
            <label className={`web-hand-login${canLogin ? '' : ' off'}`}>
              <input type="checkbox" checked={canLogin && shareOn} disabled={!canLogin} onChange={(e) => setShareOn(e.target.checked)} /> {LOGIN_LABEL(name, site)}
            </label>
          )}
          {site && <p className="hint">{canLogin ? LOGIN_HINT(name, site) : SENSITIVE_REASON(site)}</p>}
          <div className="web-sheet-act">
            <button type="button" className="btn sm" onClick={closeSheet}>Cancel</button>
            <button type="button" className="btn sm web-ask" autoFocus onClick={() => void hand()}>Hand over</button>
          </div>
        </div>
      )}
    </div>
  )
}
