import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKey, type RefObject } from 'react'
import type { ChromeWebShare, OwnerLoginInfo, OwnerSite } from '@boathouse/protocol'
import { api, errText } from '../api'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { pageFromTab, registerWebView } from '../lib/pageAttach'
import { setPageContext } from '../lib/pageContext'
import { type TabViewProps } from '../lib/tabKinds'
import { formatRelative } from '../lib/format'
import { browserWho, botBrowserTab, canShareLogin, HAND_LIMIT, HAND_LINES, HAND_TITLE, LOGIN_HINT, LOGIN_LABEL, lastWebBot, markHanded, openWebBeside, rememberWebBot, SENSITIVE_REASON, setWebUrl, SHARE_NOTE, sharedLabel, webUrlOf } from '../lib/webTab'
import { replaceTab, showMain, useWorkbench, wbDispatch } from '../lib/workbench'
import { addrRows, engineLabel, stepRow, suffixOf, type AddrRow } from '../lib/addrSuggest'
import { pagesOf } from '../lib/newTab'
import { Avatar, Tip } from '../ui'
import { siteOfUrl, webLabel, webTarget, WEB_PARTITION } from '../../../shared/webUrl'
import { Favicon } from './Favicon'
import { Icon } from './icons'

/** Closes a popover on Escape or a press outside `ref`. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key); window.addEventListener('blur', close) // a click inside the page moves focus to the webview, not a pointerdown here
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); window.removeEventListener('blur', close) }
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
  const { agents, toast, navigate, settings } = useApp()
  const wv = useRef<Webview | null>(null)
  const addr = useRef<HTMLInputElement>(null)
  const addrShow = useRef<HTMLButtonElement>(null) // the resting pill: ⌘L clicks it to start editing
  const find = useRef<HTMLInputElement>(null)
  const ready = useRef(false)
  const setTitleRef = useRef(setTitle) // Workbench passes a new setTitle whenever the tab patches; re-binding the webview listeners on that dropped dom-ready for good
  setTitleRef.current = setTitle
  const pending = useRef<string | null>(null)
  const start = useMemo(() => webUrlOf(tab.ref), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [url, setUrl] = useState(start)
  const [text, setText] = useState<string | null>(null) // the address while it is being edited
  // Address-bar autocomplete (local history, bookmarks and open tabs; main matches, nothing goes to the network) and the inline completion.
  const wb = useWorkbench()
  const [typing, setTyping] = useState(false) // the owner has typed since opening the field
  const [comp, setComp] = useState('') // the selected inline completion after the typed text
  const [sug, setSug] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [sel, setSel] = useState(-1)
  const [drop, setDrop] = useState(true)
  // Saved passwords imported from Chrome that match this page (site and username only; main fills on a click, never before).
  const [saved, setSaved] = useState<OwnerLoginInfo[]>([])
  const [keyOpen, setKeyOpen] = useState(false)
  const keyRef = useRef<HTMLDivElement>(null)
  const closeKey = useCallback(() => setKeyOpen(false), [])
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
  const [more, setMore] = useState(false) // the overflow menu
  const [pickOpen, setPickOpen] = useState(false) // the Bot menu on the split button
  const moreRef = useRef<HTMLDivElement>(null)
  const botsRef = useRef<HTMLDivElement>(null)
  const site = siteOfUrl(url)
  const closePop = useCallback(() => setPop(false), [])
  const closeSheet = useCallback(() => setSheet(false), [])
  useDismiss(pop, popRef, closePop)
  useDismiss(sheet, sheetRef, closeSheet)
  const closeMore = useCallback(() => setMore(false), [])
  const closePick = useCallback(() => setPickOpen(false), [])
  useDismiss(more, moreRef, closeMore)
  useDismiss(pickOpen, botsRef, closePick)
  const loadShared = useCallback(() => {
    if (!site) { setShared([]); return }
    api.chromeWebShared(site).then(setShared).catch(() => setShared([])) // no badge when the lookup fails
  }, [site])
  useEffect(() => { loadShared() }, [loadShared])

  useDismiss(keyOpen, keyRef, closeKey)
  useEffect(() => {
    setKeyOpen(false)
    if (loading || !ready.current || !wv.current || !window.desktop.chromeOwner) { if (!loading) setSaved([]); return }
    let dead = false
    try { void window.desktop.chromeOwner.autofill.list(wv.current.getWebContentsId()).then((l) => { if (!dead) setSaved(l) }).catch(() => { if (!dead) setSaved([]) }) } catch { setSaved([]) }
    return () => { dead = true }
  }, [url, loading])
  const fillLogin = async (l: OwnerLoginInfo) => {
    setKeyOpen(false)
    const r = await window.desktop.chromeOwner!.autofill.fill(wv.current!.getWebContentsId(), l.id).catch(() => ({ ok: false, error: 'The page could not be filled.' }))
    if (!r.ok) toast(r.error ?? 'The page could not be filled.')
  }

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
      ['page-title-updated', (e) => { const t = (e as Event & { title: string }).title; setPageTitle(t); setTitleRef.current(t || webLabel(el.getURL())) }],
      ['did-fail-load', (e) => { const f = e as Event & { errorCode: number; errorDescription: string; isMainFrame: boolean }; if (f.isMainFrame && f.errorCode !== -3) setFail(f.errorDescription || 'The page failed to load.') }],
      ['found-in-page', (e) => { const r = (e as Event & { result: { activeMatchOrdinal: number; matches: number } }).result; setFinding((f) => (f ? { ...f, at: r.activeMatchOrdinal, n: r.matches } : f)) }],
    ]
    for (const [n, h] of on) el.addEventListener(n, h)
    try { el.getURL(); ready.current = true; sync() } catch { /* not attached yet: dom-ready sets it */ }
    return () => { for (const [n, h] of on) el.removeEventListener(n, h) }
  }, [sync])

  useEffect(() => registerWebView(tab.id, () => (ready.current && wv.current ? wv.current.getWebContentsId() : null)), [tab.id]) // so a chat can attach this page (lib/pageAttach.ts)
  // A link that wanted a new window arrives from main with this page's id: it opens as another Browser tab beside this one.
  useEffect(() => window.desktop.web?.onOpen((e) => {
    if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) openWebBeside(tab.botId, e.url)
  }), [tab.botId])
  useEffect(() => window.desktop.web?.onDownload((e) => { if (focused) toast(e.ok ? `Saved ${e.name} to Downloads` : `Could not save ${e.name}`) }), [focused, toast])
  // Shortcuts the page swallowed (main forwards them) are replayed as ordinary keydowns, so ⌘T, ⌘W and the tab keys work with the page focused.
  useEffect(() => focused ? window.desktop.web?.onKey((k) => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, code: k.code, shiftKey: k.shift, metaKey: k.meta, ctrlKey: k.control, bubbles: true, cancelable: true }))
  }) : undefined, [focused])

  const openFind = useCallback(() => { setFinding((f) => f ?? { q: '', at: 0, n: 0 }); setTimeout(() => find.current?.select(), 0) }, [])
  const closeFind = () => { setFinding(null); try { wv.current?.stopFindInPage('clearSelection') } catch { /* gone */ } }
  useEffect(() => {
    if (!focused) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'l') { e.preventDefault(); if (addr.current) { addr.current.focus(); addr.current.select() } else addrShow.current?.click() }
      else if (k === 'r') { e.preventDefault(); try { loading ? wv.current?.stop() : wv.current?.reload() } catch { /* not ready */ } }
      else if (k === 'f') { e.preventDefault(); openFind() }
    }
    window.addEventListener('keydown', onKey, true) // capture: KeyNav also binds ⌘L (focus composer) and ⌘F (search) and skips events already handled
    return () => window.removeEventListener('keydown', onKey, true)
  }, [focused, loading, openFind])
  useEffect(() => { if (focused && !start) addr.current?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (sel >= 0 && rows[sel]) return pickRow(rows[sel]!)
    const t = webTarget(shownText, settings.searchEngine)
    if (!t) return
    go(t.url); endEdit(); addr.current?.blur()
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
    showMain(bot.id, { beside: true }) // a question to the Bot goes to its Main chat, in a pane beside the page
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
    markHanded(next.id!, true)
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
  const rows: AddrRow[] = typing && drop && text !== null ? addrRows(text, sug.q === text ? sug.rows : [], pagesOf(wb.tabs, webUrlOf), tab.id, settings.searchEngine) : []
  const shownText = (text ?? url) + comp
  useLayoutEffect(() => { if (comp && addr.current && text !== null) addr.current.setSelectionRange(text.length, text.length + comp.length) }, [comp, text])
  const suggestFor = (v: string, deleting: boolean) => {
    const o = window.desktop.chromeOwner
    if (!v.trim() || !o) { setSug({ q: v, rows: [] }); return }
    void o.suggest(v).then((r) => {
      setSug({ q: v, rows: r.rows })
      if (!deleting && addr.current?.value === v) setComp(suffixOf(v, r.inline)) // only while the field still holds what was asked about
    }).catch(() => {})
  }
  const typeAddr = (e: ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value
    setText(v); setComp(''); setSel(-1); setDrop(true); setTyping(true)
    suggestFor(v, /^delete/.test((e.nativeEvent as InputEvent).inputType ?? ''))
  }
  const endEdit = () => { setText(null); setComp(''); setTyping(false); setSel(-1) }
  const pickRow = (r: AddrRow) => {
    endEdit(); addr.current?.blur()
    if (r.k === 'tab') wbDispatch({ t: 'focus', id: r.p.tabId })
    else go(r.k === 'site' ? r.s.url : r.url)
  }
  const addrKey = (e: ReactKey<HTMLInputElement>) => {
    const el = e.currentTarget
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.key === 'Tab' && rows.length)) && rows.length) {
      e.preventDefault(); setComp(''); setSel(stepRow(sel, rows.length, e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1))
    } else if ((e.key === 'ArrowRight' || e.key === 'End') && comp && text !== null) {
      e.preventDefault(); el.setSelectionRange(el.value.length, el.value.length)
      const v = text + comp; setText(v); setComp(''); suggestFor(v, true)
    } else if (e.key === 'Escape' && (comp || (rows.length && drop))) {
      e.preventDefault(); e.stopPropagation()
      if (comp) setComp(''); else setDrop(false)
    }
  }
  const lead = !url || (editing && !(text ?? url)) ? 'search' : secure ? 'lock' : url.startsWith('http:') ? 'info' : 'globe'
  return (
    <div className="wb-item web">
      <div className="web-bar" role="toolbar" aria-label="Browser" title={browserWho('you')}>
        <Tip label="Back"><button type="button" className="btn ghost icon" aria-label="Back" disabled={!nav.back} onClick={() => wv.current?.goBack()}><span className="web-flip"><Icon name="chevron" size={14} /></span></button></Tip>
        <Tip label="Forward"><button type="button" className="btn ghost icon" aria-label="Forward" disabled={!nav.fwd} onClick={() => wv.current?.goForward()}><Icon name="chevron" size={14} /></button></Tip>
        <Tip label={loading ? 'Stop' : 'Reload'}><button type="button" className="btn ghost icon" aria-label={loading ? 'Stop' : 'Reload'} onClick={() => (loading ? wv.current?.stop() : wv.current?.reload())}><Icon name={loading ? 'x' : 'routines'} size={14} /></button></Tip>
        <form className="web-addr" onSubmit={submit}>
          <span className={`web-lock${secure ? ' ok' : ''}`} aria-hidden="true"><Icon name={lead} size={14} /></span>
          {editing
            ? <input ref={addr} aria-label="Address" placeholder={`Search ${engineLabel(settings.searchEngine)} or type a URL`} value={shownText} onFocus={(e) => e.currentTarget.select()} onChange={typeAddr} onKeyDown={addrKey} onBlur={endEdit} spellCheck={false} autoComplete="off"
              role="combobox" aria-expanded={rows.length > 0} aria-controls="web-sug" aria-autocomplete="both" aria-activedescendant={sel >= 0 ? `web-sug-${sel}` : undefined} />
            : <button ref={addrShow} type="button" className="web-addr-show truncate" aria-label={`Address: ${url}`} title={url} onClick={beginEdit}><strong>{shown.host}</strong><span>{shown.rest}</span></button>}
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
          <span className="web-who" title={browserWho('you')}>{browserWho('you')}</span>
          {editing && rows.length > 0 && (
            <ul id="web-sug" className="web-sug" role="listbox" aria-label="Suggestions" onMouseDown={(e) => e.preventDefault()}>
              {rows.map((r, i) => (
                <li key={i} id={`web-sug-${i}`} role="option" aria-selected={i === sel} className={`web-sug-row${i === sel ? ' sel' : ''}`} onMouseMove={() => setSel(i)} onClick={() => pickRow(r)}>
                  {r.k === 'search' ? <Icon name="search" size={14} /> : <Favicon url={r.k === 'site' ? r.s.url : r.k === 'tab' ? r.p.url : undefined} size={14} />}
                  <span className="truncate">{r.k === 'site' ? r.s.title : r.k === 'tab' ? r.p.title : r.label}</span>
                  {r.k !== 'search' && <span className="web-sug-sub truncate">{r.k === 'tab' ? 'Switch to tab' : `${r.s.kind === 'bookmark' ? 'Bookmark \u00b7 ' : ''}${webLabel(r.s.url)}`}</span>}
                </li>
              ))}
            </ul>
          )}
        </form>
        {/* Slot for page actions that sit before the overflow menu: the saved-password key (lit only when Chrome-imported logins match this page). */}
        <div className="web-slot" data-slot="web-actions">
          {saved.length > 0 && (
            <div className="web-menu-wrap" ref={keyRef}>
              <Tip label="Fill a saved login"><button type="button" className="btn ghost icon on" aria-label="Fill a saved login" aria-haspopup="menu" aria-expanded={keyOpen} onClick={() => setKeyOpen((v) => !v)}><Icon name="key" size={16} /></button></Tip>
              {keyOpen && (
                <div className="web-menu" role="menu" aria-label="Saved logins">
                  {saved.map((l) => <button key={l.id} type="button" role="menuitem" className="web-menu-item" onClick={() => void fillLogin(l)}><span className="truncate">{l.username || 'No username'}</span><kbd>{l.host}</kbd></button>)}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="web-menu-wrap" ref={moreRef}>
          <Tip label="More"><button type="button" className={`btn ghost icon${finding ? ' on' : ''}`} aria-label="More" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((v) => !v)}><Icon name="moreH" size={16} /></button></Tip>
          {more && (
            <div className="web-menu" role="menu" aria-label="More">
              <button type="button" role="menuitem" className="web-menu-item" onClick={() => { setMore(false); finding ? closeFind() : openFind() }}>
                <span>Find in page</span><kbd>{mac ? '\u2318F' : 'Ctrl+F'}</kbd>
              </button>
            </div>
          )}
        </div>
        {bot && (
          <div className="web-bot bot-scope" style={botStyleOf(bot)}>
            <button type="button" className="btn web-ask" aria-label={`Ask ${name}`} onClick={() => void ask()}>Ask<span className="web-name">{name}</span></button>
            <div className="web-split" ref={botsRef}>
              <Tip label={`Your logins in this tab don't carry over unless you choose to share them. ${name} opens this address in its own browser.`}><button type="button" className={`btn web-hand-btn${bots.length > 1 ? '' : ' solo'}`} aria-label={`Hand this tab to ${name}`} aria-expanded={sheet} disabled={!url} onClick={openHand}>Hand to<span className="web-name">{name}</span></button></Tip>
              {bots.length > 1 && (
                <button type="button" className="btn web-caret" aria-label="Choose which Bot to work with" aria-haspopup="menu" aria-expanded={pickOpen} disabled={!url} onClick={() => setPickOpen((v) => !v)}><span className="web-down"><Icon name="chevron" size={12} /></span></button>
              )}
              {pickOpen && (
                <div className="web-menu right" role="menu" aria-label="Choose which Bot to work with">
                  {bots.map((a) => (
                    <button key={a.id} type="button" role="menuitemradio" aria-checked={a.id === bot.id} className="web-menu-item" onClick={() => { pickBot(a.id); setPickOpen(false) }}>
                      <Avatar agent={a} size={18} /><span className="web-menu-name">{a.name}</span>{a.id === bot.id && <Icon name="check" size={12} />}
                    </button>
                  ))}
                </div>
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
