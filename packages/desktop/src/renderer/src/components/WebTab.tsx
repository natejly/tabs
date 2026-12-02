import { SETTINGS_PATHS } from '@boathouse/protocol'
import { createElement, useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react'
import type { ChromeWebShare, OwnerLoginInfo, SitePermKind } from '@boathouse/protocol'
import { LOCK_HINT_MS, hintOn, lockHintStep } from '../lib/lockHint'
import { wantsText } from '../../../shared/sitePermLabels'
import { api, errText } from '../api'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { HAND_MIME, attachPage, registerWebView } from '../lib/pageAttach'
import { pageContextOf } from '../lib/pageContext'
import { type TabViewProps } from '../lib/tabKinds'
import { formatRelative } from '../lib/format'
import { browserWho, clearOffer, dismissOffer, offersOff, lastWebBot, openWebTab, registerWebNav, rememberWebBot, setWebUrl, SHARE_NOTE, sharedLabel, webUrlOf } from '../lib/webTab'
import { HandOffSheet } from '../plugins/boathouse-browser/HandOffSheet'
import { currentPage, setCurrentPage } from '../lib/currentPage'
import { emit, on } from '../lib/bus'
import { stageDispatch, stageGet } from '../lib/stage'
import { markFresh, rememberActive } from '../lib/browserTabs'
import { forgetOrigin, rememberOrigin, setDriven } from '../lib/drivenTabs'
import { useHandedTabs } from '../lib/handedTabs'
import { useOwnerDriving } from '../lib/ownerDriving'
import { takeBack } from '../lib/handOff'
import { Button, Tip } from '../ui'
import { siteOfUrl, webLabel, WEB_PARTITION } from '../../../shared/webUrl'
import { setWebBar, webMoreItems, type WebBar } from '../lib/webBar'
import { ChromeImportSheet } from '../plugins/chromeimport/ChromeImportSheet'
import type { PickedElement } from '../../../shared/pickElement'
import { Favicon } from './Favicon'
import { patchPin, usePinnedSites } from '../lib/pinnedSites'
import { originOf } from '../lib/favicon'
import { noteVisit } from './LinkIcon'
import { SignInOffer } from './SignInOffer'
import { googleSignIn, isGooglePage } from '../../../shared/googleSignin'
import { Icon } from './icons'
import { PickOverlay } from './PickOverlay'
import { WebToolbar } from './WebToolbar'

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

/** "http://" muted, the host bold (punycode as is), so a long or lookalike origin is read by its host. */
function permOrigin(origin: string) {
  try { const u = new URL(origin); return <><span className="web-perm-scheme">{u.protocol}//</span><strong>{u.host}</strong></> } catch { return origin }
}

/** The subset of Electron's <webview> element this tab uses. */
interface Webview extends HTMLElement {
  reload(): void; stop(): void; goBack(): void; goForward(): void
  canGoBack(): boolean; canGoForward(): boolean
  getURL(): string; getTitle(): string; getWebContentsId(): number
  loadURL(url: string): Promise<void>
  executeJavaScript(code: string): Promise<unknown>
  findInPage(text: string, o?: { forward?: boolean; findNext?: true }): number
  stopFindInPage(a: 'clearSelection'): void
  focus(): void
}

const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/**
 * `web` tab: a normal browser page the owner drives, in an Electron <webview> on its own persistent session (main/web.ts hardens it).
 * The address opens the Open box (⌘L); "Hand to <Bot>" moves the page to the Bot's own browser.
 * ponytail: driving this same session together with the Bot (CDP into the webview, one shared login) is a later phase; today the Bot gets its own browser.
 */
/** Plain words for the usual load failures; the raw net:: code is not something the owner can act on. */
const FAIL_WORDS: [RegExp, string][] = [
  [/UNSAFE_PORT|UNSAFE_REDIRECT/, 'The browser blocks this address for safety.'],
  [/NAME_NOT_RESOLVED|DNS/, 'That address was not found. Check the spelling or your connection.'],
  [/INTERNET_DISCONNECTED|NETWORK_CHANGED/, 'You are offline.'],
  [/CONNECTION_REFUSED|CONNECTION_FAILED|ADDRESS_UNREACHABLE/, 'The site did not answer.'],
  [/TIMED_OUT/, 'The site took too long to answer.'],
  [/CERT|SSL/, 'The site has a certificate problem, so it was not opened.'],
]
const failReason = (d: string): string => FAIL_WORDS.find(([re]) => re.test(d))?.[1] ?? 'The page failed to load.'

export function WebTab({ tab, focused, setTitle }: TabViewProps) {
  const { agents, toast, settings, select, navigate, selected } = useApp()
  const wv = useRef<Webview | null>(null)
  const find = useRef<HTMLInputElement>(null)
  const ready = useRef(false)
  const setTitleRef = useRef(setTitle) // The Stage passes a new setTitle whenever the tab patches; re-binding the webview listeners on that dropped dom-ready for good
  setTitleRef.current = setTitle
  const pending = useRef<string | null>(null)
  const start = useMemo(() => webUrlOf(tab.ref), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [url, setUrl] = useState(start)
  const [addrTok, setAddrTok] = useState(0) // focuses the address pill in the toolbar row
  const openAddr = useCallback(() => { wv.current?.blur(); setAddrTok((n) => n + 1) }, []) // the page may hold the keyboard: let go of it first or the field takes focus in name only
  // Saved passwords imported from Chrome that match this page (site and username only; main fills on a click, never before).
  const [saved, setSaved] = useState<OwnerLoginInfo[]>([])
  const [keyOpen, setKeyOpen] = useState(false)
  const [form, setForm] = useState(false) // the page shows a sign-in form
  const [offerOff, setOfferOff] = useState<string[]>(offersOff) // hosts the owner said "Not now" to (kept across tabs and restarts, lib/webTab.ts)
  const dismiss = useCallback((h: string) => { dismissOffer(h); setOfferOff(offersOff()) }, [])
  const [importing, setImporting] = useState(false) // the full import sheet
  const keyRef = useRef<HTMLDivElement>(null)
  const closeKey = useCallback(() => setKeyOpen(false), [])
  const [title, setPageTitle] = useState('')
  const [loading, setLoading] = useState(false)
  const [nav, setNav] = useState({ back: false, fwd: false })
  const [fail, setFail] = useState('')
  const [finding, setFinding] = useState<{ q: string; at: number; n: number } | null>(null)
  const bots = useMemo(() => agents.filter((a) => !a.archived && !a.hidden), [agents])
  // The toolbar's Bot is the workspace's selected Bot, never the tab's opener (owner web tabs are shared across Bots). Only the hand-off sheet may aim at another Bot (its picker, or a page dropped on a Bot in the rail).
  const [handTo, setHandTo] = useState<string | null>(null)
  const bot = bots.find((a) => a.id === selected?.id) ?? bots.find((a) => a.id === lastWebBot(bots.map((x) => x.id), tab.botId)) ?? bots[0]
  const sheetBot = bots.find((a) => a.id === handTo) ?? bot
  const name = bot?.name ?? 'Bot'
  const pickBot = (id: string) => { setHandTo(id); rememberWebBot(id) }
  const handed = useHandedTabs()
  const guestId = (): number | null => { try { return ready.current && wv.current ? wv.current.getWebContentsId() : null } catch { return null } }
  const gid = guestId()
  useEffect(() => { if (gid !== null) void window.desktop.botweb?.ownerTab(gid, tab.botId) }, [gid, tab.botId]) // which Bot's tab set this page is in: scopes what that Bot is told about the owner's tabs
  const driver = gid !== null ? agents.find((a) => a.id === handed.get(gid)) : undefined // the Bot driving this very tab, if any
  const you = useOwnerDriving(gid) // the owner is using it: the Bot is paused (the tab stays the owner's to use while a Bot drives)
  // A driven page moves out of the owner's tabs into that Bot's group, and home again when the drive ends: same item, same webview, so nothing reloads.
  const driverId = driver?.id
  useEffect(() => {
    const was = stageGet().current === tab.id
    const home = setDriven(tab.id, driverId ?? null, tab.botId)
    markFresh(tab.id) // the chip rises into its new place (motion tokens; none under reduced motion)
    if (driverId || home === undefined || home === tab.botId || !agents.some((a) => a.id === home)) return
    stageDispatch({ t: 'move', id: tab.id, botId: home })
    select(home); if (was) stageDispatch({ t: 'focus', id: tab.id }) // viewing it while it came back: it stays in front
  }, [driverId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => void setDriven(tab.id, null, tab.botId), [tab.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const handedRef = useRef(false)
  handedRef.current = !!driver // a Bot's navigation of this tab must not pull keyboard focus into it
  const [sheet, setSheet] = useState(false) // the hand-over sheet
  const [pop, setPop] = useState(false) // the "Shared with" popover
  const [shared, setShared] = useState<ChromeWebShare[]>([])
  const popRef = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false) // the overflow menu
  const [pickOpen, setPickOpen] = useState(false) // the Bot menu on the split button
  const moreRef = useRef<HTMLDivElement>(null)
  const botsRef = useRef<HTMLDivElement>(null)
  const site = siteOfUrl(url)
  useEffect(() => { if (url && !driver) noteVisit(url) }, [url, !!driver]) // eslint-disable-line react-hooks/exhaustive-deps -- a page the owner has open, never one a Bot is driving
  const closePop = useCallback(() => setPop(false), [])
  // A page asked for camera, microphone, location, notifications or the clipboard (main/sitePermsMain.ts). Allow/Block is remembered for the site; closing this, leaving the page or waiting 60 s denies once.
  const [perm, setPerm] = useState<{ reqId: string; origin: string; kinds: SitePermKind[] } | null>(null)
  const answerPerm = useCallback((allow: boolean | null) => { if (!perm) return; setPerm(null); void window.desktop.web?.permissionAnswer(perm.reqId, allow).catch(() => {}) }, [perm])
  const dismissPerm = useCallback(() => answerPerm(null), [answerPerm])
  // Clickjacking guard (as Chrome): the buttons ignore input for the first half second, so a click aimed at the page cannot land on Allow.
  const [armed, setArmed] = useState(false)
  useEffect(() => { setArmed(false); if (!perm) return; const t = setTimeout(() => setArmed(true), 500); return () => clearTimeout(t) }, [perm?.reqId]) // eslint-disable-line react-hooks/exhaustive-deps -- re-arm per request only
  useEffect(() => { if (!perm) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') dismissPerm() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [perm, dismissPerm]) // a bar, not a popover: a click into the page must not answer it
  useEffect(() => window.desktop.web?.onPermission((e) => { if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) setPerm({ reqId: e.reqId, origin: e.origin, kinds: e.kinds }) }), [])
  useEffect(() => window.desktop.web?.onPermissionEnd((e) => setPerm((p) => (p?.reqId === e.reqId ? null : p))), [])
  // Electron draws no "Press Esc to exit" for pointer lock or a page's fullscreen: show ours (lib/lockHint.ts).
  const [lh, setLh] = useReducer(lockHintStep, { fs: false, lock: false })
  useEffect(() => window.desktop.web?.onPointerLock((e) => { if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) setLh('lock') }), [])
  useEffect(() => { if (!lh.lock) return; const t = setTimeout(() => setLh('lock-end'), LOCK_HINT_MS); return () => clearTimeout(t) }, [lh.lock])
  const closeSheet = useCallback(() => { setSheet(false); setHandTo(null) }, [])
  useDismiss(pop, popRef, closePop)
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
    setKeyOpen(false); setForm(false)
    if (driverId || loading || !ready.current || !wv.current || !window.desktop.chromeOwner) { if (!loading || driverId) setSaved([]); return } // a Bot driving the tab: no saved logins offered (main refuses too)
    let dead = false
    try { void window.desktop.chromeOwner.loginForm(wv.current.getWebContentsId()).then((f) => { if (!dead) setForm(f) }).catch(() => {}) } catch { /* not attached */ }
    try { void window.desktop.chromeOwner.autofill.list(wv.current.getWebContentsId()).then((l) => { if (!dead) setSaved(l) }).catch(() => { if (!dead) setSaved([]) }) } catch { setSaved([]) }
    return () => { dead = true }
  }, [url, loading, driverId])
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
  const focusedRef = useRef(focused)
  focusedRef.current = focused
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
      // After an address is typed the field closes and focus falls to the page body: hand it to the page so Space, arrows and Tab work at once. Never takes it from the composer or another field.
      ['did-stop-loading', () => { setLoading(false); sync(); if (focusedRef.current && !handedRef.current && (document.activeElement === document.body || !document.activeElement)) el.focus() }],
      ['did-navigate', () => { setLh('navigate'); sync() }], ['did-navigate-in-page', sync],
      ['enter-html-full-screen', () => setLh('enter-fs')], ['leave-html-full-screen', () => setLh('leave-fs')],
      ['page-title-updated', (e) => { const t = (e as Event & { title: string }).title; setPageTitle(t); setTitleRef.current(t || webLabel(el.getURL())) }],
      ['did-fail-load', (e) => { const f = e as Event & { errorCode: number; errorDescription: string; isMainFrame: boolean }; if (f.isMainFrame && f.errorCode !== -3) setFail(failReason(f.errorDescription)) }],
      ['found-in-page', (e) => { const r = (e as Event & { result: { activeMatchOrdinal: number; matches: number } }).result; setFinding((f) => (f ? { ...f, at: r.activeMatchOrdinal, n: r.matches } : f)) }],
    ]
    for (const [n, h] of on) el.addEventListener(n, h)
    try { el.getURL(); ready.current = true; sync() } catch { /* not attached yet: dom-ready sets it */ }
    return () => { for (const [n, h] of on) el.removeEventListener(n, h) }
  }, [sync])

  useEffect(() => registerWebView(tab.id, () => (ready.current && wv.current ? wv.current.getWebContentsId() : null)), [tab.id]) // so a chat can attach this page (lib/pageAttach.ts)
  // A link that wanted a new window arrives from main with this page's id: it opens as a new Browser tab right after this one, focused unless it asked for the background (⌘-click, middle-click).
  useEffect(() => window.desktop.web?.onOpen((e) => {
    if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) openWebTab(tab.botId, e.url, { from: tab.id, background: e.background })
  }), [tab.botId, tab.id])
  useEffect(() => window.desktop.web?.onDownload((e) => { if (focused) toast(e.ok ? `Saved ${e.name} to Downloads` : `Could not save ${e.name}`) }), [focused, toast])
  const openFind = useCallback(() => { setFinding((f) => f ?? { q: '', at: 0, n: 0 }); setTimeout(() => find.current?.select(), 0) }, [])
  const closeFind = () => { setFinding(null); try { wv.current?.stopFindInPage('clearSelection') } catch { /* gone */ } }
  useEffect(() => {
    if (!focused) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') { e.preventDefault(); try { if (e.code === 'BracketLeft') wv.current?.goBack(); else wv.current?.goForward() } catch { /* not ready */ } } // ⌘[ and ⌘]: Back and Forward
      else if (k === 'l') { e.preventDefault(); openAddr() } // focuses and selects the address
      else if (k === 'r') { e.preventDefault(); try { loading ? wv.current?.stop() : wv.current?.reload() } catch { /* not ready */ } }
      else if (k === 'f') { e.preventDefault(); openFind() }
    }
    window.addEventListener('keydown', onKey, true) // capture: KeyNav also binds ⌘L (focus composer) and ⌘F (search) and skips events already handled
    return () => window.removeEventListener('keydown', onKey, true)
  }, [focused, loading, openFind, openAddr])
  useEffect(() => { if (focused && !start) openAddr() }, []) // eslint-disable-line react-hooks/exhaustive-deps -- a blank page asks where to go

  const runFind = (q: string, forward = true, next = false) => {
    setFinding((f) => (f ? { ...f, q } : f))
    // findNext is only ever passed as true: an explicit findNext:false makes Chromium report no result at all
    try { if (q) wv.current?.findInPage(q, next ? { forward, findNext: true } : { forward }); else wv.current?.stopFindInPage('clearSelection') } catch { /* not ready */ }
  }

  // "Point at": the pick rides on the chosen Bot's page chip, like "Ask <Bot> about this page". Anything that changes the page or the tab ends pick mode.
  const [picking, setPicking] = useState(false)
  const stopPick = useCallback(() => setPicking(false), [])
  useEffect(() => { if (!focused || loading || fail) setPicking(false) }, [focused, loading, fail, url])
  const picked = async (el: PickedElement) => {
    setPicking(false)
    if (!bot) return
    if (!(await attachPage(bot.id, tab.id, el))) { toast('This page could not be attached'); return }
    if (!pageContextOf(bot.id)?.element) toast('The page changed, so the element was not attached')
    rememberWebBot(bot.id)
    if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' })
    select(bot.id); emit('focus-composer', { at: Date.now() })
  }
  const openHand = () => { setPop(false); setSheet(true) }
  // "Ask <Bot> about this page": the page rides on that Bot's composer, which gets the chat and focus (a narrow window gives the chat back the whole window).
  const askBot = async () => {
    if (!bot) return
    if (!(await attachPage(bot.id, tab.id))) { toast('This page could not be attached'); return }
    rememberWebBot(bot.id)
    if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' })
    select(bot.id); emit('focus-composer', { at: Date.now() })
  }
  useEffect(() => on('hand-page', (d) => { const e = d as { botId: string; itemId: string }; if (e.itemId === tab.id && url) { pickBot(e.botId); openHand() } }), [tab.id, url]) // eslint-disable-line react-hooks/exhaustive-deps
  // The sheet (HandOffSheet) shares the login and posts the task; this tab swaps itself for the Bot's view of the page.
  const moveToBot = async (id: string, _at: string) => {
    const g = guestId()
    if (g === null) return
    rememberOrigin(tab.id, tab.botId)
    const r = await window.desktop.botweb?.handTab(id, g).catch(() => null)
    if (!r?.ok) forgetOrigin(tab.id)
    if (!r?.ok) toast(r && !r.ok ? r.error : 'The tab could not be handed over') // the tab stays yours; the task message was already sent
    // Per-Bot tab sets: the page now belongs to the Bot that drives it, and it stays in front where the owner is looking (the chat follows it), so its banner and Take back are reachable.
    if (r?.ok) { stageDispatch({ t: 'move', id: tab.id, botId: id }); rememberActive(id, tab.id); select(id); stageDispatch({ t: 'focus', id: tab.id }) }
  }
  const stopSharing = async (g: ChromeWebShare) => {
    try { const r = await api.chromeRevoke(g.id); toast(r.status === 'pending' ? `Your login for ${g.site} will be removed when ${g.agentName}\u2019s browser is back` : `${g.agentName} no longer has your login for ${g.site}`) } catch (e) { toast(errText(e)) }
    loadShared()
    setPop(false)
  }
  // A pinned site (sidebar): main keeps its links to other sites out of it (they open as tabs); the record follows the page's address, title and best icon (apple-touch-icon or manifest, then the favicon).
  const pin = usePinnedSites().find((p) => p.id === tab.ref)
  const pinHome = pin?.home
  useEffect(() => { if (gid === null) return; void window.desktop.web?.pinned(gid, pinHome ?? null).catch(() => {}); return () => { void window.desktop.web?.pinned(gid, null).catch(() => {}) } }, [gid, pinHome])
  useEffect(() => { if (pin && url && url !== pin.url) patchPin(tab.ref, { url }) }, [pin?.id, url]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pin && title && title !== pin.title) patchPin(tab.ref, { title }) }, [pin?.id, title]) // eslint-disable-line react-hooks/exhaustive-deps
  const iconFor = pin ? originOf(url) : ''
  const iconDone = pin?.iconOf
  useEffect(() => {
    if (!pin || !iconFor || loading || iconDone === iconFor || gid === null) return
    let dead = false
    void window.desktop.web?.pageIcon(gid).then((d) => { if (!dead && d) patchPin(tab.ref, { icon: d, iconOf: iconFor }); else if (!dead) patchPin(tab.ref, { iconOf: iconFor }) }).catch(() => {})
    return () => { dead = true }
  }, [pin?.id, iconFor, iconDone, loading, gid]) // eslint-disable-line react-hooks/exhaustive-deps
  // The page last in focus (lib/currentPage.ts) stays current while the owner types in the chat beside it, and goes when the tab closes.
  useEffect(() => { if (focused && url) setCurrentPage({ url, title: title || webLabel(url) }, tab.id) }, [focused, url, title, tab.id])
  useEffect(() => () => setCurrentPage(null, tab.id), [tab.id])
  useEffect(() => on('page-handed-off', (d) => { // a drag onto a Bot rail or the toolbar: this page becomes that Bot's view
    const e = d as { botId: string; url: string }
    if (e.url === url && tab.id === currentPage()?.key) { rememberWebBot(e.botId); moveToBot(e.botId, e.url) }
  }), [focused, url]) // eslint-disable-line react-hooks/exhaustive-deps
  // The toolbar is the top rail's one row: this page publishes its address, state and actions for it (lib/webBar.ts).
  const act = useRef<WebBar['act'] | null>(null)
  act.current = {
    back: () => { try { wv.current?.goBack() } catch { /* not ready */ } }, forward: () => { try { wv.current?.goForward() } catch { /* not ready */ } },
    reload: () => wv.current?.reload(), stop: () => wv.current?.stop(),
    find: () => (finding ? closeFind() : openFind()),
    copyLink: () => { void navigator.clipboard?.writeText(url).then(() => toast('Link copied')).catch(() => {}) },
    openInChrome: () => {
      void (async () => {
        const d = window.desktop
        const r = d.openInChrome ? await d.openInChrome(url) : (await d.openExternal(url), 'default')
        toast(r === 'bad-url' ? 'That address cannot be opened outside Tabs' : r === 'chrome' ? 'Opened in Chrome' : 'Opened in your browser')
      })().catch(() => toast('Could not open the page'))
    },
    inspect: () => { try { (wv.current as unknown as { openDevTools(): void } | null)?.openDevTools() } catch { /* not ready */ } },
    importLogins: () => setImporting(true),
    fill: (id) => { const l = saved.find((x) => x.id === id); if (l) void fillLogin(l) },
    stopSharing: (id) => { const g = shared.find((x) => x.id === id); if (g) void stopSharing(g) },
    ask: () => void askBot(), hand: openHand,
  }
  const proxy = useMemo<WebBar['act']>(() => ({
    back: () => act.current!.back(), forward: () => act.current!.forward(), reload: () => act.current!.reload(), stop: () => act.current!.stop(), find: () => act.current!.find(),
    copyLink: () => act.current!.copyLink(), openInChrome: () => act.current!.openInChrome(), inspect: () => act.current!.inspect(), importLogins: () => act.current!.importLogins(),
    fill: (id) => act.current!.fill(id), stopSharing: (id) => act.current!.stopSharing(id), ask: () => act.current!.ask(), hand: () => act.current!.hand(),
  }), [])
  const barState = useMemo<WebBar>(() => ({ url, title, loading, saved: saved.map((l) => ({ id: l.id, label: l.username || 'No username', host: l.host })), shared: shared.map((g) => ({ id: g.id, label: `${g.agentName} can use your login for ${g.site}` })), act: proxy }), [url, title, loading, saved, shared, proxy])
  useEffect(() => { setWebBar(tab.id, barState) }, [tab.id, barState])
  useEffect(() => () => setWebBar(tab.id, null), [tab.id])
  const label = sharedLabel(shared, bot?.id)
  const secure = url.startsWith('https:')
  const google = googleSignIn(url)
  const [gIn, setGIn] = useState<boolean | null>(null) // the owner's web session holds a Google sign-in (null: not asked / not a Google page)
  const [gAccts, setGAccts] = useState(0) // connected Google accounts
  const onGoogle = isGooglePage(url)
  useEffect(() => {
    if (!(onGoogle || google) || loading || driver) { setGIn(null); return }
    let dead = false
    void Promise.all([window.desktop.web?.googleSignedIn(), api.googleAccounts().catch(() => [])]).then(([on, accts]) => { if (dead) return; setGIn(!!on); setGAccts(accts.length); if (on) { clearOffer('accounts.google.com'); setOfferOff(offersOff()) } }).catch(() => {})
    return () => { dead = true }
  }, [onGoogle, !!google, loading, !!driver, url]) // eslint-disable-line react-hooks/exhaustive-deps
  const offerHost = (() => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } })()
  const shown = (() => { try { const u = new URL(url); return { host: u.host.replace(/^www\./, ''), rest: `${u.pathname === '/' ? '' : u.pathname}${u.search}` } } catch { return { host: url, rest: '' } } })()
  useEffect(() => registerWebNav(tab.id, go), [tab.id, go])
  return (
    <div className="wb-item web">
      {hintOn(lh) && <div className="web-esc-hint" role="status">Press Esc to exit</div>}
      {perm && (
        <div className="web-perm-bar" role="alertdialog" aria-label="Site permission">
          <span className="web-perm-t"><Icon name="lock" size={14} /> {permOrigin(perm.origin)} wants to {wantsText(perm.kinds)}. <span className="hint">Remembered for this site; change it in {SETTINGS_PATHS.browser}.</span></span>
          <span className="web-perm-act">
            <button type="button" className="btn sm primary" disabled={!armed} onClick={() => answerPerm(true)}>Allow</button>
            <button type="button" className="btn sm" disabled={!armed} onClick={() => answerPerm(false)}>Block</button>
            <button type="button" className="btn sm ghost icon" aria-label="Not now" onClick={dismissPerm}><Icon name="x" size={12} /></button>
          </span>
        </div>
      )}
      <WebToolbar more={webMoreItems(barState)} botId={tab.botId} url={url} loading={loading} nav={nav} focusToken={addrTok} bots={bots} {...(bot ? { bot } : {})} {...(driver && gid !== null ? { driver, paused: you } : {})}
        act={{ back: () => wv.current?.goBack(), forward: () => wv.current?.goForward(), reload: () => wv.current?.reload(), stop: () => wv.current?.stop(), go }}
        picking={picking} onPick={() => { if (picking) setPicking(false); else { wv.current?.blur(); setPicking(true) } }} onAsk={() => void askBot()} onHand={openHand}
        onTakeBack={() => { if (driver && gid !== null) { void window.desktop.botweb?.takeBackTab(gid); void takeBack(driver.id, url, toast, site) } }} />
      <div className={`web-load${loading ? ' on' : ''}`} role="status" aria-label={loading ? 'Loading' : 'Loaded'} />
      {finding && (
        <div className="web-find" role="search">
          <input ref={find} aria-label="Find in page" placeholder="Find in page" value={finding.q} onChange={(e) => runFind(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); runFind(finding.q, !e.shiftKey, true) } else if (e.key === 'Escape') { e.preventDefault(); closeFind() } }} />
          <span className="hint">{finding.q ? `${finding.at} of ${finding.n}` : ''}</span>
          <button type="button" className="btn sm ghost icon" aria-label="Close find" onClick={closeFind}><Icon name="x" size={12} /></button>
        </div>
      )}
      {(google ? google.rejected || gIn === false : form) && !driver && !!offerHost && !offerOff.includes(offerHost) && ( // never over a Bot's tab: it hands a sign-in wall to the owner instead
        <SignInOffer key={offerHost} host={offerHost} saved={saved} google={google} guestId={() => (ready.current && wv.current ? wv.current.getWebContentsId() : null)}
          onFill={(l) => { void fillLogin(l); setForm(false) }} onChrome={(u) => { void (async () => { const d = window.desktop; const r = d.openInChrome ? await d.openInChrome(u) : (await d.openExternal(u), 'default'); toast(r === 'chrome' ? 'Opened in Chrome' : r === 'bad-url' ? 'That address cannot be opened outside Tabs' : 'Opened in your browser') })().catch(() => toast('Could not open Chrome')) }}
          onBrought={(next) => { toast(`Signed in to ${offerHost} from Chrome`); if (next) void wv.current?.loadURL(next); else wv.current?.reload() }} onClose={() => dismiss(offerHost)} />
      )}
      {onGoogle && gIn && !driver && !offerOff.includes('google-connect') && (
        <div className="web-offer" role="region" aria-label="Connect Google">
          <div className="web-offer-copy"><span>{gAccts ? 'Connect another Google account?' : 'Connect Google to Tabs?'}</span><span className="hint">Opens Google sign-in in your browser so your Bots can use Gmail, Calendar and Drive.</span></div>
          <div className="web-offer-act">
            <Button size="sm" variant="primary" onClick={() => navigate('connect:google')}>{gAccts ? 'Connect another Google account' : 'Connect Google to Tabs'}</Button>
            <Button size="sm" variant="ghost" onClick={() => dismiss('google-connect')}>Not now</Button>
          </div>
        </div>
      )}
      {importing && <ChromeImportSheet onClose={() => setImporting(false)} />}
      <div className="web-stage">
        {createElement('webview', { ref: wv, partition: WEB_PARTITION, allowpopups: 'true', src: start || 'about:blank', className: 'web-view' })}
        {picking && gid !== null && <PickOverlay guestId={gid} onPick={(e) => void picked(e)} onCancel={stopPick} />}
        {fail && <div className="web-fail" role="alert"><strong>This page did not load</strong><span className="hint">{fail}</span><Button size="sm" onClick={() => go(url)}>Try again</Button></div>}
      </div>
      {sheet && sheetBot && url && <HandOffSheet page={{ url, title: title || webLabel(url) }} bots={bots} botId={sheetBot.id} onBot={pickBot} onClose={closeSheet} move={moveToBot} unmove={() => { const g = guestId(); if (g !== null) void window.desktop.botweb?.takeBackTab(g) }} toast={toast} onDone={(_r, id) => { rememberWebBot(id); select(id); emit('focus-composer', { at: Date.now() }) }} />}
    </div>
  )
}
