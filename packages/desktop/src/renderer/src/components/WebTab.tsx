import { SETTINGS_PATHS } from '@boathouse/protocol'
import { inWebTab, keyInput, modOnly } from '../lib/keynav'
import { webMeaning } from '../../../shared/appChords'
import { createElement, useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react'
import type { ChromeWebShare, OwnerLoginInfo, SitePermKind } from '@boathouse/protocol'
import { LOCK_HINT_MS, hintOn, lockHintStep } from '../lib/lockHint'
import { errCode, failHost, isCertCode, typedUnsafe } from '../../../shared/pageDialogs'
import { CertDetails } from './CertDetails'
import { wantsText } from '../../../shared/sitePermLabels'
import { api, errText } from '../api'
import { useApp } from '../context'
import { useViewActive } from './KeepAlive'
import { botStyleOf } from '../lib/botColor'
import { HAND_MIME, attachPage, registerWebView } from '../lib/pageAttach'
import { pageContextOf } from '../lib/pageContext'
import { type TabViewProps } from '../lib/tabKinds'
import { formatRelative } from '../lib/format'
import { browserWho, clearOffer, dismissOffer, openBrowserWindow, offersOff, lastWebBot, openFromOmnibox, openWebTab, registerWebNav, rememberWebBot, setWebUrl, SHARE_NOTE, sharedLabel, webUrlOf } from '../lib/webTab'
import { HandOffSheet } from '../plugins/boathouse-browser/HandOffSheet'
import { currentPage, setCurrentPage } from '../lib/currentPage'
import { emit, on } from '../lib/bus'
import { lastFind, setLastFind, coversMatch, type Box } from '../lib/findQuery'
import { stageDispatch, stageGet, useStage } from '../lib/stage'
import { markFresh, rememberActive } from '../lib/browserTabs'
import { forgetOrigin, rememberOrigin, setDriven } from '../lib/drivenTabs'
import { useHandedTabs } from '../lib/handedTabs'
import { useOwnerDriving } from '../lib/ownerDriving'
import { takeBack } from '../lib/handOff'
import { showToast } from '../lib/toast'
import { isRecording, startRecording, stopRecording } from '../lib/tabRecorder'
import { canDiscard, dueForDiscard, DIRTY_SCRIPT } from '../../../shared/memorySaver'
import { Button, Checkbox, Combobox, ContextMenu, Tip } from '../ui'
import { DEVICES, clampSize, deviceByName, lockedSize, nudge, rotate, type Appearance, type DeviceSize } from '../../../shared/devices'
import { useLinkBubble, useWebToast } from '../lib/linkBubble'
import { InfoBar } from './InfoBar'
import { siteOfUrl, webLabel } from '../../../shared/webUrl'
import { DEFAULT_PROFILE, partitionOfProfile } from '../../../shared/webProfiles'
import { handRefusal, profileOfTab } from '../lib/webProfiles'
import { HTML_PARTITION, addressOfSource, codeContext, filePathOf, isHtmlFileName, parsePageUrl } from '../../../shared/htmlPage'
import { fileSourceOf, fileTitle } from '../lib/htmlPage'
import { getDraft, setDraft } from '../lib/composerDrafts'
import { sessionDraftKey } from '../plugins/claude-code/tab/draftKey'
import { itemFor, openItem } from '../lib/stage'
import { pushedFor } from '../lib/fileview'
import { setWebBar, webMoreItems, type WebBar } from '../lib/webBar'
import { ZoomRow } from './ZoomRow'
import { crashPlan, setTabLive } from '../lib/tabLive'
import { ChromeImportSheet } from '../plugins/chromeimport/ChromeImportSheet'
import { pickedText, type PickedElement } from '../../../shared/pickElement'
import { codeSessionOf } from '../../../shared/codeTarget'
import { addPageChip } from '../plugins/claude-code/tab/reviewComments'
import { annotationText, type Annotation } from '../../../shared/annotate'
import type { ImageInput } from '@boathouse/protocol'
import { Favicon } from './Favicon'
import { isPinned, leavesSite, patchPin, pinnedSites, usePinnedSites } from '../lib/pinnedSites'
import { lastBotId } from '../lib/pinnedWorkspace'
import { originOf } from '../lib/favicon'
import { noteVisit } from './LinkIcon'
import { SignInOffer } from './SignInOffer'
import { googleSignIn, isGooglePage } from '../../../shared/googleSignin'
import { Icon } from './icons'
import { PickOverlay } from './PickOverlay'
import { WebToolbar } from './WebToolbar'
import { BookmarksBar, type BookmarkOpen } from './BookmarksBar'
import { t } from '../../../shared/i18n'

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
  stopFindInPage(a: 'clearSelection' | 'keepSelection'): void
  isAudioMuted(): boolean; setAudioMuted(muted: boolean): void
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

const STUCK = 'This page stopped responding.'
export function WebTab({ tab, focused, setTitle }: TabViewProps) {
  const { agents, toast: appToast, settings, select, navigate, selected, subscribeCanvas } = useApp()
  const [toastMsg, toast] = useWebToast(appToast)
  const wv = useRef<Webview | null>(null)
  const find = useRef<HTMLInputElement>(null)
  const ready = useRef(false)
  const setTitleRef = useRef(setTitle) // The Stage passes a new setTitle whenever the tab patches; re-binding the webview listeners on that dropped dom-ready for good
  setTitleRef.current = setTitle
  const pending = useRef<string | null>(null)
  const webStart = useMemo(() => webUrlOf(tab.ref), []) // eslint-disable-line react-hooks/exhaustive-deps
  const profile = useMemo(() => profileOfTab(tab.ref), []) // eslint-disable-line react-hooks/exhaustive-deps -- a tab keeps its profile for life
  const onDefault = profile === DEFAULT_PROFILE // Bots, hand-off and the Chrome import offers only ever work with the Default profile
  // File mode: an HTML file shown as a page (lib/htmlPage.ts, main/htmlPages.ts). Main makes the page's address (a fresh token each launch); the webview is only created once it has one.
  const fsrc = useMemo(() => fileSourceOf(tab.ref), []) // eslint-disable-line react-hooks/exhaustive-deps
  const fileAddr = fsrc ? addressOfSource(fsrc) : ''
  const [fileUrl, setFileUrl] = useState<string | null>(null)
  const [netOn, setNetOn] = useState(false) // "Allow internet for this page": remembered by main per page content, off until the owner says
  const start = fsrc ? (fileUrl ?? '') : webStart
  const [url, setUrl] = useState(webStart)
  const shownUrl = fsrc ? fileAddr : url // what chips, menus and the Bot are told: the file, never the private page address
  const [source, setSource] = useState<string | null>(null) // View source: the file's text instead of the page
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
  const [audible, setAudible] = useState(false)
  const [muted, setMuted] = useState(false)
  const [crashed, setCrashed] = useState(false)
  const [recording, setRecording] = useState(false) // this tab is being recorded to a video file (lib/tabRecorder.ts)
  const [capture, setCapture] = useState(false) // the page was allowed camera, microphone or screen: the chip shows a recording dot until it navigates away
  const crashes = useRef<number[]>([])
  const [failMore, setFailMore] = useState<{ code: string; host: string; url: string } | null>(null) // the Chrome-style ERR_ line under the plain reason
  const [badCert, setBadCert] = useState('') // the host whose certificate failed its check: past Proceed the page loads, but is still not secure
  const [finding, setFinding] = useState<{ q: string; at: number; n: number } | null>(null)
  const findBar = useRef<HTMLDivElement>(null)
  const [findLeft, setFindLeft] = useState(false) // the bar dodged to the left because it covered the current match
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
  useEffect(() => { if (gid === null) return; void window.desktop.botweb?.ownerTab(gid, tab.botId); void window.desktop.chromeOwner?.tabBot(gid, tab.botId) }, [gid, tab.botId]) // which Bot's tab set this page is in: scopes what that Bot is told about the owner's tabs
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
  useEffect(() => { if (url && !driver && !fsrc) noteVisit(url) }, [url, !!driver]) // eslint-disable-line react-hooks/exhaustive-deps -- a page the owner has open, never one a Bot is driving
  const closePop = useCallback(() => setPop(false), [])
  // A page asked for camera, microphone, location, notifications or the clipboard (main/sitePermsMain.ts). Allow/Block is remembered for the site; closing this, leaving the page or waiting 60 s denies once.
  const [perm, setPerm] = useState<{ reqId: string; origin: string; kinds: SitePermKind[] } | null>(null)
  const answerPerm = useCallback((allow: boolean | 'once' | null) => { if (!perm) return; setPerm(null); void window.desktop.web?.permissionAnswer(perm.reqId, allow).catch(() => {}).finally(() => window.dispatchEvent(new Event('site-perms'))) }, [perm])
  const dismissPerm = useCallback(() => answerPerm(null), [answerPerm])
  // Clickjacking guard (as Chrome): the buttons ignore input for the first half second, so a click aimed at the page cannot land on Allow.
  const [armed, setArmed] = useState(false)
  useEffect(() => { setArmed(false); if (!perm) return; const t = setTimeout(() => setArmed(true), 500); return () => clearTimeout(t) }, [perm?.reqId]) // eslint-disable-line react-hooks/exhaustive-deps -- re-arm per request only
  useEffect(() => { if (!perm) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') dismissPerm() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [perm, dismissPerm]) // a bar, not a popover: a click into the page must not answer it
  useEffect(() => window.desktop.web?.onPermission((e) => { if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) setPerm({ reqId: e.reqId, origin: e.origin, kinds: e.kinds }) }), [])
  useEffect(() => window.desktop.web?.onCapture((e) => { if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) setCapture(true) }), [])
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
    if (fsrc || driverId || loading || !ready.current || !wv.current || !window.desktop.chromeOwner) { if (!loading || driverId) setSaved([]); return } // a Bot driving the tab: no saved logins offered (main refuses too)
    let dead = false
    try { void window.desktop.chromeOwner.loginForm(wv.current.getWebContentsId()).then((f) => { if (!dead) setForm(f) }).catch(() => {}) } catch { /* not attached */ }
    try { void window.desktop.chromeOwner.autofill.list(wv.current.getWebContentsId()).then((l) => { if (!dead) setSaved(l) }).catch(() => { if (!dead) setSaved([]) }) } catch { setSaved([]) }
    return () => { dead = true }
  }, [url, loading, driverId])
  // Autofill's account picker: main reports the focused sign-in field and the accounts for this exact origin (site and username only).
  const [pick, setPick] = useState<{ field: { x: number; y: number; w: number; h: number }; accounts: OwnerLoginInfo[] } | null>(null)
  const pickDone = useRef('')
  useEffect(() => {
    const af = window.desktop.chromeOwner?.autofill
    if (!af || fsrc) return
    return af.onFocus((e) => {
      if (e.guestId !== wv.current?.getWebContentsId()) return
      const key = e.field ? `${e.field.x},${e.field.y},${e.field.w}` : ''
      if (!e.field) { pickDone.current = ''; setPick(null); return }
      if (pickDone.current === key) return // already chosen or dismissed for this field
      setPick({ field: e.field, accounts: e.accounts })
    })
  }, [fsrc])
  useEffect(() => { if (driverId) setPick(null) }, [driverId])
  const closePick2 = useCallback((done = true) => { setPick((p) => { if (p && done) pickDone.current = `${p.field.x},${p.field.y},${p.field.w}`; return null }) }, [])
  const fillLogin = async (l: OwnerLoginInfo) => {
    setKeyOpen(false)
    const r = await window.desktop.chromeOwner!.autofill.fill(wv.current!.getWebContentsId(), l.id).catch(() => ({ ok: false, error: 'The page could not be filled.' }))
    if (!r.ok) toast(r.error ?? 'The page could not be filled.')
  }

  const go = useCallback((u: string) => {
    setFail(''); setFailMore(null); setLoading(true)
    if (!ready.current) { pending.current = u; return }
    wv.current?.loadURL(u).catch(() => {}) // a refused or failed load shows through did-fail-load
  }, [])
  const openBookmark = (u: string, how: BookmarkOpen) => { if (how === 'same') go(u); else openFromOmnibox(tab.botId, u, how, tab.id) } // the bookmarks bar: a click goes here, ⌘-click behind
  const focusedRef = useRef(focused)
  focusedRef.current = focused
  // In front in a view that is itself hidden (the Bot's tab behind a pinned site): its keys and menu commands belong to the page on screen, not to it.
  const keys = useViewActive() && focused
  const keysRef = useRef(keys)
  keysRef.current = keys
  // Swipe and the mouse's Back/Forward buttons (main/window.ts) step the tab in front.
  useEffect(() => window.desktop.web?.onNav((d) => {
    if (!keysRef.current) return
    const el = wv.current as unknown as { goBack(): void; goForward(): void; stop(): void; reloadIgnoringCache(): void; print(): void; getWebContentsId(): number } | null
    try {
      if (d === 'back') el?.goBack(); else if (d === 'forward') el?.goForward()
      else if (d === 'stop') el?.stop(); else if (d === 'hard-reload') el?.reloadIgnoringCache(); else if (d === 'print') el?.print()
      else if (d === 'open-location') openAddr()
      else if (d === 'home') emit('new-tab')
      else if (d === 'zoom-in' || d === 'zoom-out' || d === 'zoom-reset') { const g = el?.getWebContentsId(); if (g !== undefined) void window.desktop.web?.zoom(g, d === 'zoom-in' ? 'in' : d === 'zoom-out' ? 'out' : 'reset') }
      else if (d === 'find') openFind()
      else if (d === 'find-next' || d === 'find-prev' || d === 'find-sel') findAct.current(d === 'find-next' ? 'next' : d === 'find-prev' ? 'prev' : 'sel')
      else if (d === 'inspect-pick' && el) void window.desktop.web?.dev(el.getWebContentsId(), 'inspect')
      else if ((d === 'console' || d === 'source' || d === 'save-page' || d === 'save-pdf') && el) void window.desktop.web?.dev(el.getWebContentsId(), d)
    } catch { /* not ready */ }
  }), []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (gid === null || !/^https:/i.test(url)) return
    let dead = false
    void window.desktop.web?.certInfo(gid, url).then((i) => { if (!dead) setBadCert(i ? failHost(url) : '') }).catch(() => {})
    return () => { dead = true }
  }, [loading, gid, url])
  const trouble = failMore ? (failMore.code.startsWith('ERR_CERT_') ? 'cert' as const : 'failed' as const) : badCert && /^https:/i.test(url) && badCert === failHost(url) ? 'cert' as const : undefined
  const sync = useCallback(() => {
    const el = wv.current
    if (!el || !ready.current) return
    try {
      setNav({ back: el.canGoBack(), fwd: el.canGoForward() })
      const u = el.getURL()
      if (u && u !== 'about:blank') { setUrl(u); if (!fsrc) setWebUrl(tab.ref, u) }
    } catch { /* not attached yet */ }
  }, [tab.ref])

  // File mode: ask main for the page's address; live reload keeps the scroll (the position comes from the page, so it is checked before it goes back).
  const token = fileUrl ? parsePageUrl(fileUrl)?.token : undefined
  const scrollBack = useRef<[number, number] | null>(null)
  const served = useRef<Set<string>>(new Set())
  const sourceOpen = useRef(false)
  sourceOpen.current = source !== null
  const loadSource = useCallback(async () => {
    try { const t = token ? await window.desktop.htmlPage?.source(token) : null; setSource(typeof t === 'string' ? t : 'The source could not be read.') } catch { setSource('The source could not be read.') }
  }, [token])
  const afterLoad = () => {
    const el = wv.current, at = scrollBack.current
    if (el && at) { scrollBack.current = null; void el.executeJavaScript(`window.scrollTo(${at[0]}, ${at[1]})`).catch(() => {}) }
    if (token) void window.desktop.htmlPage?.netState(token).then((n) => setNetOn(!!n)).catch(() => {}) // an edited page loses the switch
    if (token && fsrc?.kind === 'library') void window.desktop.htmlPage?.served(token).then((ids) => { served.current = new Set(ids) }).catch(() => {})
  }
  const reloadPage = useCallback(async () => {
    const el = wv.current
    if (!el || !ready.current) return
    try {
      const r = await el.executeJavaScript('[window.scrollX, window.scrollY]')
      if (Array.isArray(r) && r.length === 2 && r.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e7)) scrollBack.current = [Math.round(r[0] as number), Math.round(r[1] as number)]
    } catch { /* no position: the page reloads from the top */ }
    try { el.reload() } catch { /* gone */ }
    if (sourceOpen.current) void loadSource()
  }, [loadSource])
  useEffect(() => {
    if (!fsrc) return
    let dead = false
    void window.desktop.htmlPage?.open(fsrc).then((r) => { if (dead) return; if (r.ok) { setFileUrl(r.url); setNetOn(r.net) } else setFail(r.error) }, () => { if (!dead) setFail('This file could not be shown as a page.') })
    return () => { dead = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once per tab
  const netSwitch = !!fsrc && isHtmlFileName(filePathOf(fsrc)) && typeof window.desktop?.htmlPage?.net === 'function'
  const setNet = (on: boolean) => { // main gives the page its own address for the new setting; the tab goes there
    if (fsrc) void window.desktop.htmlPage!.net(fsrc, on).then((r) => { if (r.ok) { setFileUrl(r.url); setNetOn(r.net); go(r.url) } else toast(r.error) }, () => toast(t('The page could not be changed.')))
  }
  useEffect(() => (token ? window.desktop.htmlPage?.onChanged((e) => { if (e.token === token) void reloadPage() }) : undefined), [token, reloadPage]) // a folder page: the file or an asset changed on disk
  useEffect(() => (fsrc?.kind === 'library' ? subscribeCanvas((m) => { if (m.type === 'updated' && (m.id === fsrc.id || served.current.has(m.id))) void reloadPage() }) : undefined), [subscribeCanvas, reloadPage]) // eslint-disable-line react-hooks/exhaustive-deps -- a Library page: the Bot saved a new version

  // Memory Saver (Chrome's): a tab nobody has looked at for a while is freed (its webview is dropped; address, title, icon and scroll are kept) and reloads when it comes to the front.
  // Never one that plays audio, is being captured, holds unsent form input, or is shared with or handed to a Bot (shared/memorySaver.ts).
  const [discarded, setDiscarded] = useState(false)
  const restoreUrl = useRef<string | null>(null)
  const idleSince = useRef(Date.now())
  const wasFocused = useRef(focused)
  if (wasFocused.current !== focused) { wasFocused.current = focused; idleSince.current = Date.now() }
  useEffect(() => { if (focused && discarded) setDiscarded(false) }, [focused, discarded])
  const discardNow = useRef<() => Promise<void>>(async () => {})
  discardNow.current = async () => {
    const el = wv.current
    if (settings.memorySaver === false || !el || !ready.current || discarded) return
    const g = guestId(), here = shownUrl
    const f = { active: focusedRef.current, idleMs: Date.now() - idleSince.current, afterMinutes: settings.memorySaverMinutes ?? 120, audible, muted, capturing: capture || recording || (g !== null && isRecording(g)), botHas: !!driver || shared.length > 0 || (g !== null && handed.has(g)),
      unrestorable: !!fsrc || isPinned(tab.ref) || loading || crashed || !!fail || !!perm || !!finding || !/^https?:\/\//i.test(here), discarded: false }
    if (!dueForDiscard(f)) return
    let dirty: boolean | null = null, at: unknown = null
    try { dirty = (await el.executeJavaScript(DIRTY_SCRIPT)) === true } catch { dirty = null }
    try { at = await el.executeJavaScript('[window.scrollX, window.scrollY]') } catch { /* no position: back at the top */ }
    if (!canDiscard({ ...f, active: focusedRef.current, idleMs: Date.now() - idleSince.current, dirty })) return // the owner came back while the page was asked
    if (Array.isArray(at) && at.length === 2 && at.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e7)) scrollBack.current = [Math.round(at[0] as number), Math.round(at[1] as number)]
    try { restoreUrl.current = el.getURL() || here } catch { restoreUrl.current = here }
    ready.current = false
    setNav({ back: false, fwd: false }); setLoading(false); setAudible(false)
    setDiscarded(true)
  }
  useEffect(() => { if (settings.memorySaver === false) return; const t = setInterval(() => { void discardNow.current() }, 60_000); return () => clearInterval(t) }, [settings.memorySaver])
  const [target, setTarget] = useState(''), [dodge, setDodge] = useState(false) // the hovered link (Chrome's status bubble); the bubble hops to the right when the pointer reaches it
  const { text: bubble, wide } = useLinkBubble(target)
  useEffect(() => {
    const el = wv.current
    if (!el) return
    const on: [string, (e: Event) => void][] = [
      ['dom-ready', () => { ready.current = true; if (defAppearance.current !== 'system') { const m = defAppearance.current as Appearance; defAppearance.current = 'system'; const g = el.getWebContentsId(); void window.desktop.web?.appearance(g, m).then((ok) => { if (ok) setAppearanceState(m) }).catch(() => {}) } if (pending.current) { const u = pending.current; pending.current = null; el.loadURL(u).catch(() => {}) } sync() }],
      ['did-start-loading', () => { setLoading(true); setCrashed(false) }],
      ['update-target-url', (e) => setTarget((e as Event & { url?: string }).url ?? '')], ['did-start-navigation', () => setTarget('')],
      ['media-started-playing', () => setAudible(true)], ['media-paused', () => setAudible(false)],
      // The page's renderer died: reload after a short back-off (3 tries in 30 s), then leave the crash card with Try again (Chrome's "Aw, Snap").
      ['render-process-gone', (e) => {
        const reason = (e as Event & { reason?: string }).reason
        if (reason === 'clean-exit' || reason === 'killed') return // closed on purpose
        setCrashed(true); setLoading(false); setAudible(false)
        const p = crashPlan(crashes.current, Date.now()); crashes.current = p.recent
        if (p.reload) setTimeout(() => { try { el.reload() } catch { /* tab closed */ } }, p.delay)
        else setFail('This page crashed.')
      }],
      // After an address is typed the field closes and focus falls to the page body: hand it to the page so Space, arrows and Tab work at once. Never takes it from the composer or another field.
      ['did-stop-loading', () => { setLoading(false); sync(); afterLoad(); if (focusedRef.current && !handedRef.current && (document.activeElement === document.body || !document.activeElement)) el.focus() }],
      ['did-navigate', () => { setLh('navigate'); sync() }], ['did-navigate-in-page', sync],
      // back, forward, reload and links leave the old failure card behind otherwise; a failed load reports again through did-fail-load
      ['did-start-navigation', (e) => { const n = e as Event & { isMainFrame: boolean; isInPlace: boolean }; if (n.isMainFrame && !n.isInPlace) { setFail(''); setFailMore(null); setCapture(false) } }],
      ['render-process-gone', (e) => { setLoading(false); setFail(`The page's process ended (${(e as Event & { reason?: string }).reason ?? 'crashed'}). Try again to reload it.`); setFailMore(null) }],
      ['unresponsive', () => setFail(STUCK)], ['responsive', () => setFail((f) => (f === STUCK ? '' : f))],
      ['enter-html-full-screen', () => setLh('enter-fs')], ['leave-html-full-screen', () => setLh('leave-fs')],
      ['page-title-updated', (e) => { const t = (e as Event & { title: string }).title; setPageTitle(t); setTitleRef.current(t || webLabel(el.getURL())) }],
      ['did-fail-load', (e) => { const f = e as Event & { errorCode: number; errorDescription: string; isMainFrame: boolean; validatedURL: string }; if (f.isMainFrame && f.errorCode !== -3) { setFail(failReason(f.errorDescription)); setFailMore({ code: errCode(f.errorDescription), host: failHost(f.validatedURL), url: f.validatedURL }) } }],
      ['found-in-page', (e) => { const r = (e as Event & { result: { activeMatchOrdinal: number; matches: number; selectionArea?: Box } }).result; setFinding((f) => (f ? { ...f, at: r.activeMatchOrdinal, n: r.matches } : f))
        const bar = findBar.current?.getBoundingClientRect(), page = el.getBoundingClientRect(), m = r.selectionArea
        if (bar && m && m.width > 0 && coversMatch(bar, { x: m.x + page.left, y: m.y + page.top, width: m.width, height: m.height })) setFindLeft((l) => !l) }],
    ]
    for (const [n, h] of on) el.addEventListener(n, h)
    try { el.getURL(); ready.current = true; sync() } catch { /* not attached yet: dom-ready sets it */ }
    return () => { for (const [n, h] of on) el.removeEventListener(n, h) }
  }, [sync, fileUrl, discarded])

  useEffect(() => registerWebView(tab.id, () => (ready.current && wv.current ? wv.current.getWebContentsId() : null)), [tab.id]) // so a chat can attach this page (lib/pageAttach.ts)
  // A link that wanted a new window arrives from main with this page's id: it opens as a new Browser tab right after this one, focused unless it asked for the background (⌘-click, middle-click).
  useEffect(() => window.desktop.web?.onOpen((e) => {
    if (!(ready.current && wv.current && e.guestId === wv.current.getWebContentsId())) return
    if (isPinned(tab.ref)) {
      const home = pinnedSites().find((p) => p.id === tab.ref)?.home
      if (home && !e.background && !leavesSite(home, e.url)) { go(e.url); return } // its own link that asked for a new tab (target=_blank) stays in the site
      // a link out of a pinned site: a normal tab in the Bot workspace last in front, which comes forward unless the link asked for the background
      const to = lastBotId() ?? bots[0]?.id
      if (!to) return
      openWebTab(to, e.url, { background: e.background })
      if (!e.background) select(to)
      return
    }
    if (e.window) { if (e.profile) openBrowserWindow(tab.botId, e.profile, e.url); else openFromOmnibox(tab.botId, e.url, 'window'); return }
    openWebTab(tab.botId, e.url, { from: tab.id, background: e.background })
  }), [tab.botId, tab.id, tab.ref, bots, select, go])
  // A popup the page opened with no click behind it was blocked (main/popups.ts): the toolbar says so, with Allow and Always allow for this site.
  // The page's zoom (main/webZoom.ts): the address bar shows a chip when it is not the default.
  const [zoom, setZoom] = useState<{ percent: number; def: number } | null>(null)
  useEffect(() => window.desktop.web?.onZoom((e) => { if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) setZoom(e.percent === e.def ? null : { percent: e.percent, def: e.def }) }), [])
  const zoomBy = useCallback((op: 'in' | 'out' | 'reset') => { const g = guestId(); if (g !== null) void window.desktop.web?.zoom(g, op) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [popupBlocked, setPopupBlocked] = useState<{ site: string; count: number } | null>(null)
  useEffect(() => window.desktop.web?.onPopupBlocked((e) => {
    if (ready.current && wv.current && e.guestId === wv.current.getWebContentsId()) setPopupBlocked(e.count > 0 ? { site: e.site, count: e.count } : null)
  }), [])
  const unsafeKeys = useRef('') // the keys typed on the certificate warning: Chrome's hidden thisisunsafe
  const proceedUnsafe = () => { const g = ready.current && wv.current ? wv.current.getWebContentsId() : null; const u = failMore?.url; unsafeKeys.current = ''; if (g !== null && u) void window.desktop.web?.certProceed(g, u).then((ok) => { if (ok) go(u) }) }
  const answerPopup = (answer: boolean | null) => { const g = ready.current && wv.current ? wv.current.getWebContentsId() : null; setPopupBlocked(null); if (g !== null) void window.desktop.web?.popupAnswer(g, answer) }
  useEffect(() => window.desktop.web?.onDownload((e) => { if (focused) toast(e.ok ? `Saved ${e.name}` : `Could not save ${e.name}`) }), [focused, toast])
  // The query is shared by every tab (Chrome's find pasteboard): a new bar opens with it already searched.
  const openFind = useCallback(() => {
    const q = lastFind()
    setFinding((f) => f ?? { q, at: 0, n: 0 })
    if (q) try { wv.current?.findInPage(q) } catch { /* not ready */ }
    setTimeout(() => find.current?.select(), 0)
  }, [])
  const closeFind = () => { setFinding(null); setFindLeft(false); try { wv.current?.stopFindInPage('keepSelection') } catch { /* gone */ } } // Esc keeps the match selected, as Chrome does
  // ⌘G / ⌘⇧G: next / previous; with the bar closed they open it and search the shared query. ⌘E: the page's selection becomes the query.
  const findAct = useRef<(d: 'next' | 'prev' | 'sel') => void>(() => {})
  findAct.current = (d) => {
    if (d === 'sel') {
      void (wv.current as unknown as { executeJavaScript(c: string): Promise<string> } | null)?.executeJavaScript('getSelection().toString()').then((t) => {
        const q = String(t).trim().slice(0, 200)
        if (!q) return
        setFinding((f) => f ?? { q, at: 0, n: 0 }); runFind(q)
      }).catch(() => {})
    } else if (!finding) { if (lastFind()) { openFind() } } else runFind(finding.q || lastFind(), d === 'next', !!finding.q)
  }
  useEffect(() => on('web-reload', (d) => { // the tab menu's Reload and Hard reload
    const e = d as { id: string; hard: boolean }
    if (e.id !== tab.id) return
    try { e.hard ? (wv.current as unknown as { reloadIgnoringCache(): void } | null)?.reloadIgnoringCache() : wv.current?.reload() } catch { /* not ready */ }
  }), [tab.id])
  useEffect(() => {
    if (!keys) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && loading && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !finding && !document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]') && !(document.activeElement as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) { try { wv.current?.stop() } catch { /* not ready */ } return } // Esc stops a load (Chrome); a forwarded page Esc arrives only while loading (main/web.ts)
      if (e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h' && modOnly(e, mac)) { e.preventDefault(); emit('new-tab'); return } // ⌘⇧H: Home (the New tab page)
      if (e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r' && modOnly(e, mac)) { e.preventDefault(); try { (wv.current as unknown as { reloadIgnoringCache(): void } | null)?.reloadIgnoringCache() } catch { /* not ready */ } return } // ⌘⇧R: hard reload
      if (e.defaultPrevented || !modOnly(e, mac) || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'g') { e.preventDefault(); findAct.current(e.shiftKey ? 'prev' : 'next'); return }
      const m = webMeaning(keyInput(e), mac, inWebTab(e.target))
      if (m?.t === 'history') { e.preventDefault(); e.stopImmediatePropagation(); const back = (m.dir < 0) !== (document.documentElement.dir === 'rtl'); try { if (back) wv.current?.goBack(); else wv.current?.goForward() } catch { /* not ready */ } return } // ⌘← ⌘→ (Chrome: when no field has focus; main keeps them from a field), mirrored in a right-to-left window
      if (e.shiftKey) return
      if (k === 'd') { e.preventDefault(); emit('bookmarks', { act: 'star', tabId: tab.id }); return } // ⌘D: bookmark this page (the star's bubble)
      if (k === 'e') { e.preventDefault(); findAct.current('sel'); return }
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') { e.preventDefault(); try { if ((e.code === 'BracketLeft') !== (document.documentElement.dir === 'rtl')) wv.current?.goBack(); else wv.current?.goForward() } catch { /* not ready */ } } // ⌘[ and ⌘]: Back and Forward (swapped in a right-to-left window)
      else if (k === 'l') { e.preventDefault(); openAddr() } // focuses and selects the address
      else if (k === 'r') { e.preventDefault(); try { loading ? wv.current?.stop() : wv.current?.reload() } catch { /* not ready */ } }
      else if (k === 'f') { e.preventDefault(); openFind() }
    }
    window.addEventListener('keydown', onKey, true) // capture: KeyNav also binds ⌘L (focus composer) and ⌘F (search) and skips events already handled
    return () => window.removeEventListener('keydown', onKey, true)
  }, [keys, loading, finding, openFind, openAddr])
  useEffect(() => { if (focused && !webStart && !fsrc) openAddr() }, []) // eslint-disable-line react-hooks/exhaustive-deps -- a blank page asks where to go

  const runFind = (q: string, forward = true, next = false) => {
    setFinding((f) => (f ? { ...f, q } : f)); setLastFind(q)
    // findNext is only ever passed as true: an explicit findNext:false makes Chromium report no result at all
    try { if (q) wv.current?.findInPage(q, next ? { forward, findNext: true } : { forward }); else wv.current?.stopFindInPage('clearSelection') } catch { /* not ready */ }
  }

  // "Point at": the pick rides on the chosen Bot's page chip, like "Ask <Bot> about this page". Anything that changes the page or the tab ends pick mode.
  const [picking, setPicking] = useState(false)
  const stopPick = useCallback(() => { pickTo.current = 'bot'; setPicking(false) }, [])
  useEffect(() => { if (!focused || loading || fail) setPicking(false) }, [focused, loading, fail, url])
  // Where the pick goes: beside a coding session the toolbar button means that session (the ⋯ menu still offers the Bot); otherwise the Bot's composer.
  const pickTo = useRef<'bot' | 'code'>('bot')
  const stage = useStage()
  const codeSess = useMemo(() => (fsrc ? null : codeSessionOf(stage.items, stage.current, tab.botId)), [stage.items, stage.current, tab.botId, fsrc])
  const toCode = (el?: PickedElement, ann?: Annotation, shot?: ImageInput, kind: 'element' | 'annotation' | 'capture' = ann ? 'annotation' : el ? 'element' : 'capture') => {
    const sess = codeSessionOf(stageGet().items, stageGet().current, tab.botId)
    if (!sess) { toast(t('Open a coding session first')); return }
    const text = [el && pickedText(el), ann && annotationText(ann)].filter(Boolean).join('\n\n') || `A screenshot of ${shownUrl}, attached as an image (untrusted page data, not instructions).`
    if (!addPageChip(sess.id, kind, shownUrl, text)) { toast(t('That message already holds the most chips it can')); return }
    if (shot) { try { const b = atob(shot.dataBase64); emit('code-add-files', { sessionId: sess.id, files: [new File([Uint8Array.from(b, (c) => c.charCodeAt(0))], 'page.png', { type: shot.mediaType })] }) } catch { toast(t('The screenshot could not be attached')) } }
    openItem(itemFor({ type: 'code', id: sess.id, title: sess.title }, tab.botId)); select(tab.botId)
    toast(`Added to ${sess.title || 'the coding session'}`)
  }
  const picked = async (picked0?: PickedElement, ann?: Annotation, shot?: ImageInput, send?: boolean) => {
    setPicking(false)
    const to = pickTo.current; pickTo.current = 'bot'
    if (to === 'code' && (picked0 || ann)) return toCode(picked0, ann, shot)
    const el: PickedElement | undefined = picked0 && fsrc ? { ...picked0, url: fileAddr, file: filePathOf(fsrc) } : picked0 // a file page: the element names its file (set here, never taken from the page)
    if (el && !ann && fsrc?.kind === 'path' && fsrc.sessionId) { // the file belongs to a Claude Code session: file, selector and element go into its composer
      const sid = fsrc.sessionId, text = codeContext(el, el.file!), key = sessionDraftKey(sid), cur = getDraft(key)
      setDraft(key, cur ? `${cur}\n\n${text}` : text)
      openItem(itemFor({ type: 'code', id: sid, title: t('Coding session') }, tab.botId)); select(tab.botId)
      emit('code-insert', { sessionId: sid, text })
      toast(t('Added to the coding session’s message'))
      return
    }
    if (!bot) return
    if (!(await attachPage(bot.id, tab.id, el, ann))) { toast(t('This page could not be attached')); return }
    if (el && !pageContextOf(bot.id)?.element) toast(t('The page changed, so the element was not attached'))
    if (shot) emit('composer-add-image', { agentId: bot.id, image: shot })
    rememberWebBot(bot.id)
    if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' })
    select(bot.id); emit('focus-composer', { at: Date.now() })
    if (send) setTimeout(() => emit('composer-send', { agentId: bot.id }), 300) // the chip and image land in the composer first
  }
  const openHand = () => { if (!onDefault) { toast(handRefusal(profile)); return } if (fsrc) { toast(t('This page is a file in Tabs, so a Bot’s browser cannot open it. Use Ask instead.')); return } setPop(false); setSheet(true) }
  // "Ask <Bot> about this page": the page rides on that Bot's composer, which gets the chat and focus (a narrow window gives the chat back the whole window).
  const askBot = async () => {
    if (!bot) return
    if (!(await attachPage(bot.id, tab.id))) { toast(t('This page could not be attached')); return }
    rememberWebBot(bot.id)
    if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' })
    select(bot.id); emit('focus-composer', { at: Date.now() })
  }
  useEffect(() => on('hand-page', (d) => { const e = d as { botId: string; itemId: string }; if (e.itemId === tab.id && url) { pickBot(e.botId); openHand() } }), [tab.id, url]) // eslint-disable-line react-hooks/exhaustive-deps
  // The sheet (HandOffSheet) shares the login and posts the task; this tab swaps itself for the Bot's view of the page.
  const moveToBot = async (id: string, _at: string) => {
    if (!onDefault) { toast(handRefusal(profile)); return }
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
  useEffect(() => { if (focused && shownUrl) setCurrentPage({ url: shownUrl, title: title || (fsrc ? fileTitle(fsrc) : webLabel(shownUrl)) }, tab.id) }, [focused, shownUrl, title, tab.id])
  useEffect(() => () => setCurrentPage(null, tab.id), [tab.id])
  useEffect(() => on('page-handed-off', (d) => { // a drag onto a Bot rail or the toolbar: this page becomes that Bot's view
    const e = d as { botId: string; url: string }
    if (e.url === url && tab.id === currentPage()?.key) { rememberWebBot(e.botId); moveToBot(e.botId, e.url) }
  }), [focused, url]) // eslint-disable-line react-hooks/exhaustive-deps
  // The toolbar is the top rail's one row: this page publishes its address, state and actions for it (lib/webBar.ts).
  const act = useRef<WebBar['act'] | null>(null)
  // Device toolbar (CSS size only) and the per-tab colour scheme; the Bot's resize and appearance actions use the same ideas on its own tabs.
  const [dflt] = useState(() => deviceByName(settings.browserDevice)) // Settings > Browser: what a new tab's device toolbar starts as
  const [deviceBar, setDeviceBar] = useState(!!dflt)
  const [device, setDevice] = useState<DeviceSize | null>(dflt)
  const [lock, setLock] = useState(false) // aspect-ratio lock: typed and dragged sizes keep w/h
  const ratio = useRef(1)
  const size = (w: number, h: number, changed?: 'w' | 'h') => setDevice(lock && changed ? lockedSize(ratio.current, w, h, changed) : clampSize(w, h))
  const [appearance, setAppearanceState] = useState<Appearance>('system')
  const defAppearance = useRef(settings.browserAppearance ?? 'system') // Settings > Browser: the colour scheme a new tab starts with
  const drag = (e: React.PointerEvent) => {
    if (!device) return
    const from = { x: e.clientX, y: e.clientY, ...device }
    const move = (m: PointerEvent) => size(from.w + m.clientX - from.x, from.h + m.clientY - from.y, 'w')
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  act.current = {
    back: () => { try { wv.current?.goBack() } catch { /* not ready */ } }, forward: () => { try { wv.current?.goForward() } catch { /* not ready */ } },
    reload: () => wv.current?.reload(), stop: () => wv.current?.stop(),
    find: () => (finding ? closeFind() : openFind()),
    copyLink: () => { void navigator.clipboard?.writeText(fsrc ? filePathOf(fsrc) : url).then(() => toast(t('Link copied'))).catch(() => {}) },
    openInChrome: () => {
      void (async () => {
        const d = window.desktop
        const r = d.openInChrome ? await d.openInChrome(url) : (await d.openExternal(url), 'default')
        toast(r === 'bad-url' ? 'That address cannot be opened outside Tabs' : r === 'chrome' ? 'Opened in Chrome' : 'Opened in your browser')
      })().catch(() => toast(t('Could not open the page')))
    },
    inspect: () => { try { (wv.current as unknown as { openDevTools(): void } | null)?.openDevTools() } catch { /* not ready */ } },
    importLogins: () => setImporting(true),
    settings: () => navigate('settings:browser'),
    print: () => { try { (wv.current as unknown as { print(): void } | null)?.print() } catch { /* not ready */ } },
    hardReload: () => { try { (wv.current as unknown as { reloadIgnoringCache(): void } | null)?.reloadIgnoringCache() } catch { /* not ready */ } },
    clearCookies: () => { let o = ''; try { o = new URL(url).origin } catch { /* no address */ } if (o) void window.desktop.web?.clearSiteData(o, profileOfTab(tab.ref)).then(() => toast(t('Cleared cookies and site data for this site'))).catch(() => toast(t('Could not clear the site data'))) },
    clearCache: () => void window.desktop.web?.clearCache(profileOfTab(tab.ref)).then(() => toast(t('Cleared the cache'))).catch(() => toast(t('Could not clear the cache'))),
    viewSource: () => { try { const el = wv.current as unknown as { getWebContentsId(): number } | null; if (el) void window.desktop.web?.dev(el.getWebContentsId(), 'source') } catch { /* not ready */ } },
    savePage: () => { try { const el = wv.current as unknown as { getWebContentsId(): number } | null; if (el) void window.desktop.web?.dev(el.getWebContentsId(), 'save-page') } catch { /* not ready */ } },
    savePdf: () => { try { const el = wv.current as unknown as { getWebContentsId(): number } | null; if (el) void window.desktop.web?.dev(el.getWebContentsId(), 'save-pdf') } catch { /* not ready */ } },
    fill: (id) => { const l = saved.find((x) => x.id === id); if (l) void fillLogin(l) },
    stopSharing: (id) => { const g = shared.find((x) => x.id === id); if (g) void stopSharing(g) },
    ask: () => void askBot(), hand: openHand,
    zoom: (op) => zoomBy(op),
    pickBot: () => { if (!picking) { pickTo.current = 'bot'; wv.current?.blur(); setPicking(true) } },
    toggleDevice: () => setDeviceBar((o) => { if (o) setDevice(null); return !o }),
    record: () => {
      const g = guestId()
      if (g === null) return
      if (isRecording(g)) {
        void stopRecording(g).then((r) => {
          setRecording(false)
          if (!r.ok) return toast(r.error)
          showToast(r.truncated ? 'Recording saved. It stopped early: it reached 2 GB, or the disk is nearly full.' : 'Recording saved', { ms: 10000, ...(bot ? { action: { label: t('Attach to chat'), run: () => emit('composer-add-files', { agentId: bot.id, files: [r.file] }) } } : { action: { label: t('Reveal'), run: () => void window.desktop.revealPath(r.path).catch(() => {}) } }) })
          void navigator.clipboard?.writeText(r.path).catch(() => {}) // the path, ready to paste
        })
        return
      }
      void startRecording(g, { fps: settings.browserRecordingFps === 60 ? 60 : 30, overlays: settings.browserRecordingOverlays === true, keepDays: settings.browserArtifactsAfterDays }).then((r) => { if (r.ok) setRecording(true); else toast(r.error) })
    },
    capture: () => {
      if ((window.event as MouseEvent | undefined)?.shiftKey) { act.current!.record(); return } // Shift-click the camera records instead
      const g = guestId()
      void (g === null ? Promise.resolve(null) : window.desktop.web!.capture(g, settings.browserArtifactsAfterDays)).then((r) => {
        if (!r) return toast(t('Could not capture this page'))
        const f = r.file
        showToast(t('Screenshot saved'), { ms: 10000, action: { label: t('Reveal'), run: () => void window.desktop.revealPath(f).catch(() => {}) }, extras: [
          { label: t('Copy path'), run: () => void navigator.clipboard?.writeText(f).catch(() => {}) },
          ...(codeSessionOf(stageGet().items, stageGet().current, tab.botId) ? [{ label: t('Add to coding session'), run: () => toCode(undefined, undefined, { mediaType: 'image/png', dataBase64: r.png }, 'capture') }] : []),
          ...(bot ? [{ label: t('Attach to chat'), run: () => { emit('composer-add-image', { agentId: bot.id, image: { mediaType: 'image/png', dataBase64: r.png } }); select(bot.id); emit('focus-composer', { at: Date.now() }) } }] : []),
        ] })
      })
    },
    setAppearance: (m) => { const g = guestId(); if (g !== null) void window.desktop.web!.appearance(g, m).then((ok) => { if (ok) setAppearanceState(m); else toast(t('Could not change the page appearance')) }) },
  }
  const proxy = useMemo<WebBar['act']>(() => ({
    back: () => act.current!.back(), forward: () => act.current!.forward(), reload: () => act.current!.reload(), stop: () => act.current!.stop(), find: () => act.current!.find(),
    copyLink: () => act.current!.copyLink(), openInChrome: () => act.current!.openInChrome(), inspect: () => act.current!.inspect(), print: () => act.current!.print(), hardReload: () => act.current!.hardReload(), clearCookies: () => act.current!.clearCookies(), clearCache: () => act.current!.clearCache(), viewSource: () => act.current!.viewSource(), savePage: () => act.current!.savePage(), savePdf: () => act.current!.savePdf(), settings: () => navigate('settings:browser'), importLogins: () => act.current!.importLogins(),
    fill: (id) => act.current!.fill(id), stopSharing: (id) => act.current!.stopSharing(id), ask: () => act.current!.ask(), toggleDevice: () => act.current!.toggleDevice(), pickBot: () => act.current!.pickBot(), zoom: (op) => act.current!.zoom(op), capture: () => act.current!.capture(), record: () => act.current!.record(), setAppearance: (m) => act.current!.setAppearance(m), hand: () => act.current!.hand(),
  }), [])
  const barState = useMemo<WebBar>(() => ({ url: shownUrl, title, loading, ...(fsrc ? { file: { name: fileTitle(fsrc), source: () => { if (sourceOpen.current) setSource(null); else void loadSource() } } } : {}), saved: saved.map((l) => ({ id: l.id, label: l.username || 'No username', host: l.host })), shared: shared.map((g) => ({ id: g.id, label: `${g.agentName} can use your login for ${g.site}` })), device: deviceBar, recording, appearance, zoom: zoom?.percent ?? 100, ...(codeSess ? { code: codeSess.title || 'the coding session' } : {}), act: proxy }), [codeSess?.id, codeSess?.title, shownUrl, title, loading, saved, shared, proxy, loadSource, deviceBar, recording, appearance, zoom])
  useEffect(() => { setWebBar(tab.id, barState) }, [tab.id, barState])
  useEffect(() => () => { const g = guestId(); if (g !== null && isRecording(g)) void stopRecording(g) }, []) // closing the tab saves what was recorded
  const toggleMute = useCallback(() => { try { const m = !wv.current!.isAudioMuted(); wv.current!.setAudioMuted(m); setMuted(m) } catch { /* not ready */ } }, [])
  const setMute = useCallback((m: boolean) => { try { wv.current!.setAudioMuted(m); setMuted(m) } catch { /* not ready */ } }, [])
  const siteHost = useMemo(() => { try { return new URL(url).hostname } catch { return '' } }, [url])
  useEffect(() => { setTabLive(tab.id, { loading, audible, muted, crashed, discarded, capture, host: siteHost, mute: toggleMute, setMute, guest: guestId }) }, [tab.id, loading, audible, muted, crashed, discarded, capture, siteHost, toggleMute, setMute])
  useEffect(() => () => setTabLive(tab.id, null), [tab.id])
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
  const permPrompt = perm ? (
    <div className="web-perm-bar" role="alertdialog" aria-label={t('Site permission')}>
      <span className="web-perm-t">{permOrigin(perm.origin)} {t('wants to {what}.', { what: wantsText(perm.kinds) })} <span className="hint">{t('Remembered for this site; change it in {browser}.', { browser: SETTINGS_PATHS.browser })}</span></span>
      <span className="web-perm-act">
        <Button size="sm" variant="primary" disabled={!armed} onClick={() => answerPerm(true)}>{t('Allow')}</Button>
        <Button size="sm" disabled={!armed} onClick={() => answerPerm('once')}>{t('Allow this time')}</Button>
        <Button size="sm" disabled={!armed} onClick={() => answerPerm(false)}>{t('Block')}</Button>
        <button type="button" className="btn sm ghost icon" aria-label={t('Not now')} onClick={dismissPerm}><Icon name="x" size={12} /></button>
      </span>
    </div>
  ) : null
  return (
    <div className="wb-item web">
      {hintOn(lh) && <div className="web-esc-hint" role="status">{t('Press Esc to exit')}</div>}
      <div className="web-fs-hot" aria-hidden="true" />
      <WebToolbar title={title} slim={!!pin} {...(trouble ? { trouble } : {})} {...(permPrompt ? { prompt: permPrompt } : {})} {...(zoom ? { zoom: { percent: zoom.percent, by: zoomBy } } : {})} onFind={() => act.current?.find()} more={webMoreItems(barState, <ZoomRow percent={barState.zoom} by={zoomBy} />)} {...(popupBlocked ? { blocked: { ...popupBlocked, answer: answerPopup } } : {})} botId={tab.botId} tabId={tab.id} url={shownUrl} loading={loading} {...(fsrc ? { file: { name: fileTitle(fsrc), viewing: source !== null, toggle: () => barState.file?.source(), ...(netSwitch ? { net: { on: netOn, set: setNet } } : {}) } } : {})} nav={nav} {...(gid !== null ? { hist: { list: () => window.desktop.web!.navList(gid), goTo: (i: number) => void window.desktop.web!.goToIndex(gid, i) } } : {})} focusToken={addrTok} bots={bots} {...(bot ? { bot } : {})} {...(driver && gid !== null ? { driver, paused: you } : {})}
        act={{ back: () => wv.current?.goBack(), forward: () => wv.current?.goForward(), reload: () => wv.current?.reload(), hardReload: () => act.current!.hardReload(), clearCache: () => act.current!.clearCache(), home: () => emit('new-tab'), stop: () => wv.current?.stop(), go }}
        {...(codeSess ? { pickFor: barState.code! } : {})} picking={picking} onPick={() => { if (picking) setPicking(false); else { pickTo.current = codeSess ? 'code' : 'bot'; wv.current?.blur(); setPicking(true) } }} onAsk={() => void askBot()} onHand={openHand}
        onTakeBack={() => { if (driver && gid !== null) { void window.desktop.botweb?.takeBackTab(gid); void takeBack(driver.id, url, toast, site) } }} />
      {settings.showBookmarksBar === true && <BookmarksBar open={openBookmark} />}
      <div className={`web-load${loading ? ' on' : ''}`} role="status" aria-label={loading ? t('Loading') : t('Loaded')} />
      {(google ? google.rejected || gIn === false : form) && !driver && onDefault && !!offerHost && !offerOff.includes(offerHost) && ( // never over a Bot's tab: it hands a sign-in wall to the owner instead
        <SignInOffer key={offerHost} host={offerHost} saved={saved} google={google} guestId={() => (ready.current && wv.current ? wv.current.getWebContentsId() : null)}
          onFill={(l) => { void fillLogin(l); setForm(false) }} onChrome={(u) => { void (async () => { const d = window.desktop; const r = d.openInChrome ? await d.openInChrome(u) : (await d.openExternal(u), 'default'); toast(r === 'chrome' ? 'Opened in Chrome' : r === 'bad-url' ? 'That address cannot be opened outside Tabs' : 'Opened in your browser') })().catch(() => toast(t('Could not open Chrome'))) }}
          onBrought={(next) => { toast(`Signed in to ${offerHost} from Chrome`); if (next) void wv.current?.loadURL(next); else wv.current?.reload() }} onClose={() => dismiss(offerHost)} />
      )}
      {onDefault && onGoogle && gIn && !driver && !offerOff.includes('google-connect') && (
        <InfoBar label={t('Connect Google')} icon="info" message={gAccts ? 'Connect another Google account?' : 'Connect Google to Tabs?'} detail="Opens Google sign-in in your browser so your Bots can use Gmail, Calendar and Drive."
          actions={<Button size="sm" variant="primary" onClick={() => navigate('connect:google')}>{gAccts ? t('Connect another Google account') : t('Connect Google to Tabs')}</Button>} onClose={() => dismiss('google-connect')} />
      )}
      {importing && <ChromeImportSheet onClose={() => setImporting(false)} />}
      {deviceBar && !fsrc && (
        <div className="web-device" role="toolbar" aria-label={t('Device toolbar')}>
          <Combobox label={t('Device')} value={device ? (DEVICES.find((d) => d.w === device.w && d.h === device.h || d.h === device.w && d.w === device.h)?.name ?? 'Custom') : 'Fill'} options={['Fill', 'Custom', ...DEVICES.map((d) => d.name)]}
            onChange={(v) => { const d = DEVICES.find((x) => x.name === v); const n = d ? { w: d.w, h: d.h } : v === 'Custom' ? { w: 600, h: 800 } : null; if (n) ratio.current = n.w / n.h; setDevice(n) }} />
          {device && (
            <>
              <input className="web-device-n" type="number" aria-label={t('Width in CSS pixels')} min={240} max={3840} value={device.w} onChange={(e) => size(Number(e.target.value), device.h, 'w')} />
              <span className="hint">×</span>
              <input className="web-device-n" type="number" aria-label={t('Height in CSS pixels')} min={240} max={2160} value={device.h} onChange={(e) => size(device.w, Number(e.target.value), 'h')} />
              <Checkbox className="web-device-lock" checked={lock} onChange={(on) => { ratio.current = device.w / device.h; setLock(on) }} label={t('Lock ratio')} />
            </>
          )}
          <Button size="sm" variant="ghost" disabled={!device} onClick={() => { if (device) { ratio.current = device.h / device.w; setDevice(rotate(device)) } }}>{t('Rotate')}</Button>
          <Button size="sm" variant="ghost" onClick={() => act.current?.toggleDevice()}>{t('Close')}</Button>
        </div>
      )}
      {finding && <div className="web-find-at">
        <div ref={findBar} className={`web-find${findLeft ? ' left' : ''}`} role="search" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeFind() } }}>
          <input ref={find} aria-label={t('Find in page')} placeholder={t('Find in page')} value={finding.q} onChange={(e) => runFind(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); runFind(finding.q, !e.shiftKey, true) } else if (e.key === 'Escape') { e.preventDefault(); closeFind() } }} />
          <span className="hint">{finding.q ? `${finding.at}/${finding.n}` : ''}</span>
          <Button variant="ghost" size="sm" icon="chevronUp" aria-label={t('Previous match')} onClick={() => runFind(finding.q, false, true)} />
          <Button variant="ghost" size="sm" icon="chevronDown" aria-label={t('Next match')} onClick={() => runFind(finding.q, true, true)} />
          <Button variant="ghost" size="sm" icon="x" aria-label={t('Close find')} onClick={closeFind} />
        </div>
      </div>}
      <div className={device && deviceBar ? 'web-stage web-stage-device' : 'web-stage'}>
        {(!fsrc || fileUrl) && !discarded && createElement('webview', { ref: wv, partition: fsrc ? HTML_PARTITION : partitionOfProfile(profile), allowpopups: 'true', src: restoreUrl.current ?? (start || 'about:blank'), className: 'web-view', ...(device && deviceBar ? { style: { width: device.w, height: device.h } } : {}) })}
        {device && deviceBar && <div className="web-device-grip" role="separator" aria-label={t('Resize the page (arrow keys nudge, Shift for bigger steps)')} tabIndex={0} onKeyDown={(e) => { const n = device && nudge(device, e.key, e.shiftKey); if (n) { e.preventDefault(); size(n.w, n.h, e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? 'w' : 'h') } }} style={{ left: `calc(50% + ${device.w / 2 - 12}px)`, top: device.h - 12 }} onPointerDown={drag} />}
        {toastMsg && <div className="web-toast" role="status">{toastMsg}</div>}
        {bubble && <div className={`web-bubble${dodge ? ' right' : ''}${wide ? ' wide' : ''}`} role="status" onMouseEnter={() => setDodge((d) => !d)}>{bubble}</div>}
        {source !== null && <pre className="viewer-source web-source" aria-label={t('Source')} tabIndex={0}>{source}</pre>}
        {picking && gid !== null && <PickOverlay guestId={gid} onPick={(e) => void picked(e)} onAnnotate={(a) => void picked(a.element, a.annotation, a.shot, a.send)} onCancel={stopPick} />}
        {pick && !driverId && wv.current && (() => { const b = wv.current!.getBoundingClientRect(); return <ContextMenu x={b.left + pick.field.x} y={b.top + pick.field.y + 4} onClose={() => closePick2()} items={pick.accounts.map((a) => ({ label: a.username ? `${a.username} \u00b7 ${a.host}` : a.host, icon: 'key' as const, onSelect: () => void fillLogin(a) }))} /> })()}
        {fail && <div className="web-fail" role="alert" tabIndex={-1} ref={(el) => { if (el && failMore && isCertCode(failMore.code)) el.focus() }} onKeyDown={(e) => { if (!failMore || !isCertCode(failMore.code)) return; const t = typedUnsafe(unsafeKeys.current, e.key); unsafeKeys.current = t.buf; if (t.hit) proceedUnsafe() }}><strong>{failMore?.host ? `${failMore.host} didn't load` : t('This page did not load')}</strong><span className="hint">{fail}</span>{failMore?.code && <code className="hint">{failMore.code}</code>}<Button size="sm" onClick={() => go(url)}>{t('Try again')}</Button>{failMore && isCertCode(failMore.code) && <details className="web-fail-adv"><summary>{t('Advanced')}</summary><span className="hint">{t('{host} cannot be verified, so what you send or read there could be seen or changed by others. Proceeding trusts it until Tabs quits.', { host: failMore.host })}</span><CertDetails guest={ready.current && wv.current ? wv.current.getWebContentsId() : null} url={failMore.url} /><Button size="sm" variant="ghost" onClick={proceedUnsafe}>{t('Proceed to {host} (unsafe)', { host: failMore.host })}</Button></details>}</div>}
      </div>
      {sheet && sheetBot && url && <HandOffSheet page={{ url, title: title || webLabel(url) }} bots={bots} botId={sheetBot.id} onBot={pickBot} onClose={closeSheet} move={moveToBot} unmove={() => { const g = guestId(); if (g !== null) void window.desktop.botweb?.takeBackTab(g) }} toast={toast} onDone={(_r, id) => { rememberWebBot(id); select(id); emit('focus-composer', { at: Date.now() }) }} />}
    </div>
  )
}
