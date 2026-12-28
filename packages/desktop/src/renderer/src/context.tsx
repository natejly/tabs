import { setTimeFormat, subscribeSystemTime, systemTimeVersion } from './lib/timeFormat'
import { agentPageOpened } from './lib/agentPages'
import { refreshPending } from './lib/botApprovals'
import { DEFAULT_SETTINGS, EMPTY_LAYOUT, isCustomThemeId, rescuePatch, modePatch, nextMode, themeById, themeMode, type Agent, type BotExchange, type Crew, type CrewFloor, type InstanceInfo, type Machine, type Routine, type CrewsState, type Settings, type Task } from '@boathouse/protocol'
import { setDevModeLocal } from './lib/devMode'
import { toggleRail } from './lib/railHidden'
import { scoped, windowAgent } from './lib/workspace'
import { POP_APP } from './lib/popScope'
import { popOutFront } from './lib/popFront'
import { closeItem } from './lib/closeItem'
import { isAppPop, popAgent, type AppPop } from './lib/popout'
import { hotStable, type HotData } from './lib/hotStable'
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { isAuthExpired, subscribeAuth } from './lib/authState'
import { kickOutbox } from './lib/chatSend'
import { api, errText, getConnection } from './api'
import { setModelsHost } from './components/ModelSelect'
import { emit, noteSelected, on, requestCodeComposer } from './lib/bus'
import { installKeyRules } from './lib/keyRules'
import { chordOf, chordsForMain, effective } from '../../shared/keybindings'
import { setSearchTemplate } from '../../shared/webUrl'
import { getLocale, loadLocale, resolveLocale, setLocale, subscribeLocale } from '../../shared/i18n'
import { openAppNext, openIntegrationNext } from './lib/tour'
import { unreadWatcher, upsertById } from './lib/entries'
import { replyText } from './lib/visibility'
import { createMoments } from './lib/moments'
import { applyChromeMetrics, applyLook } from './lib/appearance'
import { openThemeEditor } from './lib/themeEditor'
import { mergeSettingsPatch, sameSettings } from './lib/settingsPatch'
import { mergeExchanges, type Muted } from './lib/exchanges'
import { parseHref } from './lib/href'
import { isMock } from './lib/mock'
import type { PanelItem } from './lib/panel'
import { flashSetting } from './lib/settingsFocus'
import { VIEWS, botTabOf, parseConnect, integrationTarget, resolvePage, settingsPage, settingsRow, viewTarget, type BotTab, type SettingsPage, type View } from './lib/nav'
import { askConfirm, BoathouseMark, modalOpen, Button } from './ui'
import { useEvents } from './useEvents'
import { dismissLayer, isCloseKey } from './lib/closeKey'
import { appKey, inEditor } from './lib/inEditor'
import { inWebTab, MODAL } from './lib/keynav'
import { refetchThreads, setThreads } from './lib/threads'
import { aimSettings } from './lib/botSettings'
import { htmlPageItem, newFileTab } from './lib/htmlPage'
import { osTarget } from './lib/osLink'
import { setStartLink } from './lib/startLink'
import { PR_LINK } from './plugins/pulls/PrLink'
import { newWebTab } from './lib/webTab'
import { itemFor, layoutOf, openItem, openPanel, setLayout, stageDispatch, stageGet, stageSubscribe, useStage, viewingItem } from './lib/stage'
import { parseCodeTarget, viewingCodeIds } from './lib/codeNote'
import { failedAfter, type FailedChat } from './lib/failedChats'
import { prefetchStartCoding, revalidateStartCoding } from './lib/startCoding'
import { hereMachineId } from './plugins/claude-code/FolderBrowser'
import { showError, showToast, ToastLayer } from './lib/toast'
import { ingestSnapShot } from './lib/snapShot'
import { applyLive, chatKey } from './lib/chatCache'
import { setUiPrefs } from './lib/uiPrefs'
import { replacePreviews, setPreview } from './lib/previews'
import { planEntryToast, planNoticeEvent, type ToastPlan } from './lib/chatToasts'
import { t as tl } from '../../shared/i18n'


export type { View }
/** `by`: who wrote the version. `meta`: its pin or live-refresh link changed (no new version). */
export type CanvasMsg = { type: 'updated'; id: string; version: number; by?: 'agent' | 'owner' } | { type: 'deleted'; id: string } | { type: 'meta'; id: string }
export type BotEditorState = null | { mode?: 'bot'; agent?: Agent; /** Tab to open first (e.g. 'proactivity'). */ tab?: BotTab; /** Open the General tab's "More" group (a search result for the model or permissions row). */ more?: boolean }
export const nameForId = (agents: Agent[], crews: Crew[], id?: string): string => agents.find((a) => a.id === id)?.name ?? crews.find((c) => c.id === id)?.name ?? 'Bot'

/** Toast an action failure; it stays until dismissed. For non-component code: `.catch(notifyError)`. */
export function notifyError(e: unknown) { showError(errText(e)) }

interface AppState {
  /** Transient bottom-right toast (`ms` default 4s). `undo` adds a button; give it a longer `ms`. Failures use notifyError. */
  toast: (msg: string, opts?: { ms?: number; undo?: { label: string; run(): void } }) => void
  agents: Agent[]
  /** Rail folders and order (crews plugin). `setCrews` is the optimistic update. */
  crews: CrewsState
  /** The crews list has been read at least once (a failed first read leaves it empty, which is not "no crews"). */
  crewsReady: boolean
  setCrews(s: CrewsState): void
  /** Live floor per crew (who is thinking, whether it is running). */
  crewFloors: Record<string, CrewFloor>
  /** Bot-to-Bot exchanges by id: live over SSE, loaded when a chat opens (newest ~300 kept). */
  exchanges: Record<string, BotExchange>
  /** Pairs the owner muted (from -> to). */
  mutedPairs: Muted[]
  /** Fetch exchanges (one Bot's, one crew's, or all) into `exchanges`. */
  loadExchanges(opts?: { agentId?: string; crewId?: string; limit?: number }): Promise<void>
  setMutedPairs(m: Muted[]): void
  tasks: Task[]
  routines: Routine[]
  machines: Machine[]
  /** What this server is called ("sliger-ubuntu"), for every sentence that says where something runs. */
  instance: InstanceInfo | null
  settings: Settings
  /** Re-read settings from the server without writing. */
  reloadSettings(): Promise<void>
  /** Merges onto the latest settings locally and sends only the patch (the server merges; nested records one level deep). */
  patchSettings(patch: Partial<Settings>): Promise<void>
  /** Desktop-local display preference (main/local-settings.ts). */
  /** Desktop-local: reveals the advanced Settings crews. */
  devMode: boolean
  setDevMode(on: boolean): Promise<void>
  /** Selected Settings page (remembered across launches). */
  page: SettingsPage
  setPage(p: SettingsPage): void
  /** Chat entry to scroll to and highlight once its Bot's transcript has loaded; Chat clears it. */
  focusEntry: { agentId: string; entryId: string } | null
  setFocusEntry(f: { agentId: string; entryId: string } | null): void
  /** Open a `chat/<agentId>?entry=<entryId>` link (a notice card, a notification). */
  openHref(href: string): void
  halted: boolean
  stopAll(): Promise<void>
  resume(): Promise<void>
  /** False once the live stream has been down for 3 s after it first opened (server restart, network drop). */
  offline: boolean
  /** The server rejected this computer's token and a refresh did not fix it: show "Sign-in expired" with Pair again. */
  authExpired: boolean
  /** When this Bot last had any entry, delta or activity event on the live stream (client clock). Read it on a timer; it never re-renders. */
  eventAt(agentId: string): number | undefined
  unread: Set<string>
  /** agent id -> session id of a chat whose newest outcome is an error (cleared by any later reply or message). */
  failedChats: Record<string, FailedChat>
  /** Transient live line per working Bot (server `activity` events); absent = none yet. */
  activity: Record<string, string>
  markRead(id: string): void
  /** 'chat' | 'chat:<agentId>' | 'library' | 'settings' | 'settings:<page>' | 'usage' | 'activity' | 'routines' | 'tasks' (usage, activity, routines and tasks open Settings) */
  navigate(view: string): void
  selectedId: string | null
  /** The selected Bot; null while a crew is open. */
  selected: Agent | null
  /** The open crew, when `selectedId` is a crew id. */
  selectedCrew: Crew | undefined
  /** Open a Bot (or crew). `sessionId`: the thread an item belongs to (a side thread's approval or card); without it a Bot opens on its Main chat. */
  select(id: string, o?: { open?: boolean }): void
  view: View
  setView(v: View): void
  /** Select that Bot's chat and open the item in its side panel. */
  /** Open a doc/canvas as a focused tab in its Bot's workspace (agentId omitted: selected Bot, else main). A name from before tabs: it is not a split. */
  openBeside(item: PanelItem, agentId?: string): void
  /** Open a file/canvas/doc in that chat's Bot panel Library at its latest version. */
  openInLibrary(item: PanelItem, agentId?: string, opts?: { focus?: boolean }): void
  /** Open a viewer item as a focused tab on the Stage, or focus it if already open (`beside`: split beside the current item; `focus: false`: a background tab). */
  openTab(item: PanelItem, agentId?: string, opts?: { beside?: boolean; focus?: boolean }): void
  /** Canvas SSE events (lossless, unlike state). Returns unsubscribe. */
  subscribeCanvas(cb: (m: CanvasMsg) => void): () => void
  editor: BotEditorState
  setEditor(e: BotEditorState): void
  refreshAgents(): Promise<void>
  /** Apply fields to one Bot in local state at once (optimistic); the caller sends the PATCH, reconciles with refreshAgents and undoes it on error. */
  patchAgent(id: string, patch: Partial<Agent>): void
  refreshRoutines(): Promise<void>
  removeAgent(id: string): void
  agentName(id?: string): string
}

const Ctx = hotStable((import.meta as unknown as { hot?: HotData }).hot, 'AppCtx', () => createContext<AppState | null>(null)) // one identity across HMR re-runs of this file
/** The doc/canvas/file currently shown in this Bot's side panel; the composer sends it with each message as "owner is viewing X vN". */
export const useActivePanelItem = (agentId: string): PanelItem | null => {
  return viewingItem(useStage(), agentId)
}
/** A canvas changed on the server: refresh open items' version, or close them when it was deleted. */
function canvasToStage(m: Exclude<CanvasMsg, { type: 'meta' }>): void {
  for (const i of stageGet().items) {
    if (i.item?.id !== m.id) continue
    if (m.type === 'deleted') stageDispatch({ t: 'close', id: i.id })
    else stageDispatch({ t: 'patch', id: i.id, patch: { item: { ...i.item, version: m.version } } })
  }
}
/** Renders children as if `agent` were the selected Bot (a split-screen tile's chat). */
/** `sessionId`: show that thread of the Bot instead of its open one (two threads of one Bot side by side). */
export function ScopedBot({ agent, sessionId, children }: { agent: Agent; sessionId?: string; children: ReactNode }) {
  const v = useApp()
  const value = useMemo(() => {
    const me = sessionId && sessionId !== agent.currentSessionId ? { ...agent, currentSessionId: sessionId } : agent
    return { ...v, agents: me === agent ? v.agents : v.agents.map((a) => (a.id === agent.id ? me : a)), selected: me, selectedId: agent.id, selectedCrew: undefined }
  }, [v, agent, sessionId])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export const useApp = (): AppState => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}
/** The assist window renders outside AppProvider. Callers there get null instead of a thrown tree. */
export const useAppOptional = (): AppState | null => useContext(Ctx)

/** Provider for a pop-out window: just enough of AppState for the viewers (live canvas events, defaults for the rest). Docking sends the item back to the main window. */
export function PopOutProvider({ subscribeCanvas, children }: { subscribeCanvas: AppState['subscribeCanvas']; children: ReactNode }) {
  const value = useMemo(() => ({
    agents: [], crews: { crews: [], layout: EMPTY_LAYOUT }, crewsReady: false, exchanges: {}, settings: DEFAULT_SETTINGS, devMode: false, selectedId: null, selected: null,
    subscribeCanvas, openBeside: (item: PanelItem) => void Promise.resolve(window.desktop.dock?.(item as never)).catch(() => {}),
  }) as unknown as AppState, [subscribeCanvas])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** Dev galleries (`#chat-states`): AppState from fixtures, no server. Unlisted members are no-op functions, so a component that calls one never throws. */
export function StaticAppProvider({ value, children }: { value: Partial<Record<keyof AppState, unknown>>; children: ReactNode }) {
  const v = useMemo(() => new Proxy(value, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : () => Promise.resolve()) }) as unknown as AppState, [value])
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [splash, setSplash] = useState(true) // overlay outlives `ready` just long enough to cross-fade into the app
  useEffect(() => { if (ready) { const t = setTimeout(() => setSplash(false), 360); return () => clearTimeout(t) } }, [ready])
  const [agents, setAgents] = useState<Agent[]>([])
  const [crews, setCrews] = useState<CrewsState>({ crews: [], layout: EMPTY_LAYOUT })
  const [crewsReady, setCrewsReady] = useState(false)
  const [crewFloors, setCrewFloors] = useState<Record<string, CrewFloor>>({})
  const [exchanges, setExchanges] = useState<Record<string, BotExchange>>({})
  const [mutedPairs, setMutedPairs] = useState<Muted[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [routines, setRoutines] = useState<Routine[]>([])
  const [machines, setMachines] = useState<Machine[]>([])
  const [instance, setInstance] = useState<InstanceInfo | null>(null)
  const [focusEntry, setFocusEntry] = useState<{ agentId: string; entryId: string } | null>(null)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  // Interface language (shared/i18n): the catalog loads on demand, then the subtree below remounts in it, and main follows for its menus.
  const wantLocale = resolveLocale(settings.language, navigator.languages)
  useEffect(() => { let live = true; void loadLocale(wantLocale).then(() => { if (live) setLocale(wantLocale) }, () => {}); return () => { live = false } }, [wantLocale])
  const locale = useSyncExternalStore(subscribeLocale, getLocale)
  useEffect(() => { document.documentElement.lang = locale === 'en-XA' ? 'en' : locale; window.desktop.setLocale?.(locale)?.catch(() => {}) }, [locale])
  const timeTick = useSyncExternalStore(subscribeSystemTime, systemTimeVersion) // a system 12/24-hour or region change re-renders every consumer below
  setTimeFormat(settings.timestampFormat) // every clock the app writes reads this (lib/timeFormat.ts)
  // The open chat survives a reload or a relaunch (the workbench used to restore it through its focused pane); a Bot that is gone falls back to the main Bot below.
  // Per server (lib/workspace): another backend's Bot ids mean nothing here. Before the connection the key is the local one; the first load re-reads it under this server's key.
  const [selectedId, setSelectedId] = useState<string | null>(() => { if (windowAgent()) return windowAgent(); try { return localStorage.getItem(scoped('boathouse.selected')) } catch { return null } })
  const savedSelection = useRef(false)
  useEffect(() => { try { if (selectedId) localStorage.setItem(scoped('boathouse.selected'), selectedId); else localStorage.removeItem(scoped('boathouse.selected')) } catch { /* private mode */ } }, [selectedId])
  // A Bot deleted while it was open (here or elsewhere): fall back to the main Bot, or none, so nothing keeps requesting the dead id.
  useEffect(() => {
    if (!ready) return
    setSelectedId((cur) => cur && (agents.some((x) => x.id === cur) || crews.crews.some((c) => c.id === cur)) ? cur : (agents.find((x) => x.isMain) ?? agents[0])?.id ?? null)
  }, [ready, agents, crews])
  const [view, setViewState] = useState<View>('chat')
  // 'library' is not a page: every way in (⌘⇧E, the sidebar, a link) opens the Library tab for the current Bot.
  const setView = useCallback((v: View) => {
    if (v !== 'library') return setViewState(v)
    const id = selectedIdRef.current ?? agentsRef.current[0]?.id
    setViewState('chat')
    if (id) openPanel(id, 'Library')
  }, [])
  const canvasSubs = useRef(new Set<(m: CanvasMsg) => void>())
  const subscribeCanvas = useCallback<AppState['subscribeCanvas']>((cb) => { canvasSubs.current.add(cb); return () => { canvasSubs.current.delete(cb) } }, []) // stable: a new identity per render would resubscribe every canvas hook and reset its presence chip
  const [editor, setEditorState] = useState<BotEditorState>(null)
  const [unread, setUnread] = useState<Set<string>>(() => new Set())
  const [failedChats, setFailedChats] = useState<Record<string, FailedChat>>({})
  const [activity, setActivity] = useState<Record<string, string>>({})
  const [devMode, setDevModeState] = useState(false)
  const [page, setPageState] = useState<SettingsPage>(() => {
    try { return resolvePage(localStorage.getItem('settings-page') ?? '') ?? 'general' } catch { return 'general' }
  })
  const setPage = useCallback((p: SettingsPage) => { setPageState(p); try { localStorage.setItem('settings-page', p) } catch { /* private mode */ } }, [])
  const startedAt = useRef(Date.now())
  const moments = useRef(createMoments(startedAt.current))
  const settingsRef = useRef(settings)
  const patchRef = useRef<(patch: Partial<Settings>) => Promise<void>>(async () => {}) // the ⌘⌥⇧A mode cycle runs before patchSettings is defined
  settingsRef.current = settings
  setUiPrefs(settings)
  setSearchTemplate(settings.searchTemplate) // the Custom search engine's address (shared/webUrl)
  const missed = useRef(false) // an event/refetch was skipped while patching; resync once the patches settle
  const patching = useRef(0) // in-flight patchSettings calls; a `settings` event or refetch landing meanwhile would clobber the optimistic state
  const agentsRef = useRef(agents)
  agentsRef.current = agents
  const crewsRef = useRef(crews)
  crewsRef.current = crews
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const viewRef = useRef({ view, selectedId })
  viewRef.current = { view, selectedId }

  const load = useCallback(async () => {
    const [a, t, r, m, s, sec] = await Promise.all([api.agents(), api.tasks(), api.routines(), api.machines(), api.settings(), api.crews().catch(() => null)])
    if (sec) { setCrews(sec); setCrewsReady(true) }
    setAgents(a); setTasks((cur) => t.map((x) => { const c = cur.find((y) => y.id === x.id); return c && x.status === 'running' && c.status !== 'running' ? c : x }).concat(cur.filter((c) => !t.some((x) => x.id === c.id)))); // a slow snapshot must not turn a task the stream already finished back into running
    setRoutines(r); setMachines(m); setSettings({ ...DEFAULT_SETTINGS, ...s })
    api.instance().then((i) => { setInstance(i); setModelsHost(i.name) }).catch(() => {}) // an older server has none: copy falls back to "this computer"
    api.agentPreviews().then(replacePreviews).catch(() => {}) // older servers have none
    api.failedChats().then(setFailedChats).catch(() => {})
    const first = !savedSelection.current
    let saved: string | null = null
    if (first) { savedSelection.current = true; saved = windowAgent(); if (!saved) try { saved = localStorage.getItem(scoped('boathouse.selected')) } catch { /* private mode */ } }
    setSelectedId((c) => { const cur = first ? saved : c; return cur && (a.some((x) => x.id === cur) || sec?.crews.some((cr) => cr.id === cur)) ? cur : (a.find((x) => x.isMain) ?? a[0])?.id ?? null })
  }, [])

  const boot = useCallback(() => {
    setError(null)
    getConnection().then(load).then(() => { setReady(true); void hereMachineId(); prefetchStartCoding() }).catch((e) => setError(errText(e)))
  }, [load])
  useEffect(boot, [boot])
  // Keep the error splash up while retrying quietly (remote server down at startup).
  // `tries` re-arms the timer when a retry fails with the same text (the message alone would not change state, so it would retry once and stop).
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => { getConnection().then(load).then(() => { setReady(true); setError(null) }).catch((e) => { setError(errText(e)); setTries((n) => n + 1) }) }, 3000)
    return () => clearTimeout(t)
  }, [error, tries, load])

  // The start-coding cache stays warm while the app is open: back to the window, and every few minutes (its freshness window keeps this to one quiet request).
  useEffect(() => {
    if (!ready) return
    const on = (): void => { if (!document.hidden) prefetchStartCoding() }
    document.addEventListener('visibilitychange', on); window.addEventListener('focus', on)
    const t = setInterval(on, 120_000)
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on); clearInterval(t) }
  }, [ready])

  useEffect(() => { window.desktop.getDevMode?.().then(setDevModeState).catch(() => {}) }, [])
  // data-dev mirrors Dev mode for CSS hooks.
  useEffect(() => { document.documentElement.toggleAttribute('data-dev', devMode); try { setDevModeLocal(devMode) } catch { /* no storage */ } }, [devMode]) // devModeOn() (errText, useDevMode) reads this mirror
  const setDevMode = useCallback(async (on: boolean) => {
    setDevModeState(on)
    try { await window.desktop.setDevMode(on) } catch (e) { setDevModeState(!on); throw e }
  }, [])

  // Main points prefers-color-scheme at the chosen theme (nativeTheme.themeSource), so popups and the overlay follow it.
  useEffect(() => {
    if (!ready) return // defaults would overwrite the pre-painted look until Settings loads
    applyLook(settings) // first: the quick-entry window main rebuilds for the new switch paints from this cached look
    window.desktop.setTheme?.(isCustomThemeId(settings.theme) ? themeById(settings.theme).base : settings.theme).catch(() => {}) // applyLook registered the custom themes above; main knows built-in ids only: a custom theme goes as its base
    window.desktop.setGlass?.(settings.liquidGlass !== false).catch(() => {})
    if (settings.theme !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: dark)') // System: repaint when the OS flips
    const on = () => applyLook(settings)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [ready, settings.theme, settings.liquidGlass, settings.glassOpacity, settings.contrast, settings.panelAnimation, settings.fontFamily, settings.density, settings.accent, settings.radius, settings.chatWidth, settings.htmlPreviewWidth, settings.separateFonts, settings.promptFontSize, settings.codeFontSize, settings.promptFontFamily, settings.codeFontFamily, settings.terminalFontFamily, settings.fontSmoothing, settings.codeWordWrap, settings.customThemes, settings.themeLight, settings.themeDark])

  const refreshSettings = useCallback(async () => {
    const s = await api.settings()
    if (patching.current) { missed.current = true; return } // the patch response is newer
    setSettings((cur) => sameSettings(cur, { ...DEFAULT_SETTINGS, ...s }))
  }, [])
  // Pick up changes made elsewhere (theme/accent from the phone) when the window comes back.
  useEffect(() => {
    if (!ready) return
    const back = () => { if (document.visibilityState === 'visible') void refreshSettings().catch(() => {}) }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back) }
  }, [ready, refreshSettings])
  const markRead = useCallback((id: string) => {
    setUnread((u) => { if (!u.has(id)) return u; const n = new Set(u); n.delete(id); return n })
    if (agentsRef.current.find((a) => a.id === id)?.markedUnread) api.updateAgent(id, { markedUnread: false }).catch(() => {})
  }, [])
  const select = useCallback((id: string, o?: { open?: boolean }) => {
    void o // `open` is kept for callers: the chat is always home now
    selectedIdRef.current = id // navigate() reads this in the same tick (a memory hit selects its Bot, then opens that Bot's editor)
    setSelectedId(id); setView('chat'); markRead(id)
  }, [markRead])
  // Settings of an existing Bot are the lower half of its Details tab; the dialog is only for a new Bot.
  const setEditor = useCallback((e: BotEditorState) => {
    if (!e?.agent) return setEditorState(e)
    select(e.agent.id)
    aimSettings(e.agent.id, { tab: e.tab, more: e.more })
    openPanel(e.agent.id, 'Details')
  }, [select])
  useEffect(() => noteSelected(selectedId), [selectedId])
  useEffect(() => { if (view === 'chat' && selectedId) markRead(selectedId) }, [view, selectedId, markRead])
  useEffect(() => { if (!POP_APP) window.desktop.setVisibleChat?.(view === 'chat' ? selectedId : null)?.catch(() => {}) }, [view, selectedId]) // the main window's alone: a chat window must not say what the main one shows
  // The main process shows a banner for a coding note only while the owner is away; it needs to know which session tabs are on screen.
  useEffect(() => {
    if (POP_APP) return
    let last = ''
    const report = () => { const ids = viewingCodeIds(stageGet(), view); if (ids.join() === last) return; last = ids.join(); window.desktop.setViewingCode?.(ids)?.catch(() => {}) }
    report()
    return stageSubscribe(report)
  }, [view])

  // Opening a crew: fetch its floor once; the 'crewfloor' channel keeps it current after that.
  const openCrewId = crews.crews.some((c) => c.id === selectedId) ? selectedId : null
  useEffect(() => {
    if (!openCrewId) return
    api.crewFloor(openCrewId).then((f) => setCrewFloors((cur) => ({ ...cur, [f.crewId]: f }))).catch(() => {})
  }, [openCrewId])

  const loadExchanges = useCallback(async (opts: { agentId?: string; crewId?: string; limit?: number } = {}) => {
    const r = await api.exchanges({ limit: 100, ...opts })
    setExchanges((c) => mergeExchanges(c, r.exchanges))
    // a scoped fetch only knows its own muted pairs: union; an unscoped one is the full list
    setMutedPairs((cur) => (opts.agentId || opts.crewId ? [...cur, ...r.muted.filter((m) => !cur.some((c) => c.from === m.from && c.to === m.to))] : r.muted))
  }, [])
  // Opening a chat: load its Bot-to-Bot exchanges once (cards find theirs by entry id); 'exchange' events keep them current.
  useEffect(() => {
    if (!ready || !selectedId) return
    void loadExchanges(openCrewId ? { crewId: openCrewId } : { agentId: selectedId }).catch(() => {})
  }, [ready, selectedId, openCrewId, loadExchanges])

  const openHref = useCallback((href: string) => {
    const t = parseHref(href)
    if (!t) return
    if (!t.entryId) return select(t.agentId)
    setFocusEntry({ agentId: t.agentId, entryId: t.entryId })
    select(t.agentId, { open: true })
  }, [select])

  /** The Bot a link from outside opens on: the open chat's, else the main Bot. */
  const linkOwner = () => (agentsRef.current.find((x) => x.id === selectedIdRef.current && x.kind === 'bot') ?? agentsRef.current.find((x) => x.isMain) ?? agentsRef.current[0])?.id
  const openCodeSession = useCallback((agentId: string, sessionId: string, title = 'Coding session') => {
    const bot = [...agentsRef.current, ...crewsRef.current.crews].some((x) => x.id === agentId) ? agentId : linkOwner() ?? agentId // a link from another computer names a Bot this server does not have
    openItem(itemFor({ type: 'code', id: sessionId, title }, bot)); select(bot)
  }, [select]) // eslint-disable-line react-hooks/exhaustive-deps -- linkOwner reads refs
  const runOsTarget = (t: NonNullable<ReturnType<typeof osTarget>>) => {
    const id = linkOwner()
    if (t.kind === 'signin') { if (t.provider) { setPage('models'); return setView('settings') } showToast(tl('Signed in. You can close the browser tab.')); return }
    if (!id) return
    if (t.kind === 'link' || t.kind === 'file') { setView('chat'); select(id); const item = t.kind === 'link' ? (PR_LINK.test(t.url) ? { kind: 'pulls' as const, ref: t.url, botId: id, title: t.url.replace('https://github.com/', '').replace('/pull/', ' #') } : newWebTab(id, t.url)) : newFileTab(id, { kind: 'path', path: t.path }); return void setTimeout(() => openItem(item), 60) }
    if (t.kind === 'draft') { // only ever fills the draft: the owner reads it, then sends
      const bot = t.agentId && agentsRef.current.some((x) => x.id === t.agentId) ? t.agentId : id
      select(bot)
      if (t.start) { setView('chat'); setStartLink({ text: t.text, ...t.start }); requestCodeComposer(bot); return showToast(tl('A link filled the new coding session box. Read it before you start.'), { id: 'draft-link' }) }
      showToast(t.stripped ? 'A link filled your draft. Hidden characters were removed from it. Read it before you send.' : 'A link filled your draft. Read it before you send.', { id: 'draft-link' })
      return void setTimeout(() => emit('prefill', { text: t.text, append: true }), 150)
    }
  }
  const readyRef = useRef(ready)
  readyRef.current = ready
  const early = useRef<string[]>([]) // links that started the app: which Bot they open on is known only once the Bots are
  const navigate = useCallback((raw: string) => {
    const target = viewTarget(raw)
    const code = parseCodeTarget(target) // a coding note was clicked: that session's tab
    const os = osTarget(target) // a link another app handed to Tabs: a page tab, a draft, a sign-in return, an HTML file
    if (!readyRef.current && (code || target.startsWith('chat:') || (os && os.kind !== 'signin'))) { early.current.push(raw); return } // a chat too: the first load picks the chat last open on that server
    if (code) return openCodeSession(code.agentId, code.sessionId)
    if (target.startsWith('chat:')) { return select(target.slice(5).split('?')[0]!) } // chat:<id> (an old `?thread=` suffix is ignored: a Bot has one chat)
    if (target.startsWith('connect:') && target.length > 8) { const c = parseConnect(target.slice(8)); openAppNext(c.id, !c.account, c.account); emit('apps:open'); setPage('connections'); return setView('settings') } // open the app's page and start its connect flow (or one account's Reconnect)
    if (target === 'pref:full-urls' || target === 'pref:warn-quit') { const k = target === 'pref:full-urls' ? 'showFullUrls' : 'warnBeforeQuit'; return void patchSettings({ [k]: !(k === 'warnBeforeQuit' ? settingsRef.current.warnBeforeQuit === true : settingsRef.current.showFullUrls === true) }).catch(() => {}) } // the View and app menu checkboxes
    if (os) return runOsTarget(os)
    if (target === 'chat') {
      const a = agentsRef.current
      const main = a.find((x) => x.isMain) ?? a[0]
      return main ? select(main.id) : setView('chat')
    }
    const tab = botTabOf(target)
    if (tab) { // Memory, routines and the rest of what belongs to one Bot live in its editor: the selected Bot's, else the main one
      const a = agentsRef.current.filter((x) => x.kind === 'bot')
      const bot = a.find((x) => x.id === selectedIdRef.current) ?? a.find((x) => x.isMain) ?? a[0]
      return bot ? setEditor({ agent: bot, tab }) : undefined
    }
    const p = settingsPage(target)
    if (p) { const iid = integrationTarget(target); if (iid) { openIntegrationNext(iid); emit('integrations:open') } setPage(p); const row = settingsRow(target); if (row) flashSetting(row); return setView('settings') }
    if ((VIEWS as readonly string[]).includes(target)) setView(target as View)
  }, [select, setPage, openCodeSession, setEditor])
  const navRef = useRef(navigate)
  navRef.current = navigate
  useEffect(() => { window.desktop.onNavigate?.((v) => navRef.current(v)) }, [])
  useEffect(() => { if (ready) for (const raw of early.current.splice(0)) navRef.current(raw) }, [ready])
  // SnapShots: the shortcut captured another app's window. It goes into the open chat's draft (else the main Bot's), and Tabs comes to the front.
  useEffect(() => window.desktop.snapShot?.onCapture((c) => {
    const id = selectedIdRef.current ?? (agentsRef.current.find((a) => a.isMain) ?? agentsRef.current[0])?.id
    if (!id) return
    if (viewRef.current.view !== 'chat' || viewRef.current.selectedId !== id) navRef.current(`chat:${id}`)
    setTimeout(() => { const note = ingestSnapShot(id, c); if (note) showToast(note) }, 120) // the draft's composer must be mounted
  }), [])
  useEffect(() => window.desktop.snapShot?.onError((m) => showToast(m, { id: 'snapshot-error' })), [])
  useEffect(() => window.desktop.onChromeMetrics?.(applyChromeMetrics), [])
  useEffect(() => window.desktop.onQuitHint?.(() => showToast(tl('Hold ⌘Q to quit'), { id: 'quit-hint', ms: 1500 })), [])
  useEffect(() => window.desktop.onCodeToast?.((t) => showToast(t.text, { id: `code:${t.target}`, action: { label: tl('Open'), run: () => navRef.current(t.target) } })), [])
  useEffect(() => window.desktop.onFullScreen?.((on) => { document.documentElement.classList.toggle('native-fs', on) }), []) // the Bot pill sits by the traffic lights, which native full screen removes
  useEffect(() => on('navigate', (t) => navRef.current(String(t))), [])
  // Open a chat, session or tab in this window: a pop-out window does it for its own thing when it is ready, and the main window does it when that window is docked.
  const openApp = useCallback((it: AppPop) => {
    const bot = popAgent(it)
    if (it.type === 'chat') return select(it.id)
    if (it.type === 'code') return openCodeSession(bot, it.id, it.title)
    openItem({ kind: 'web', ref: it.id, botId: bot, title: it.title })
    select(bot)
  }, [select, openCodeSession])
  const besideRef = useRef<AppState['openBeside']>(() => {})
  useEffect(() => window.desktop.onDock?.((item) => (isAppPop(item) ? openApp(item) : besideRef.current(item as PanelItem))), [openApp]) // a pop-out window was docked: show it in the side viewer (a chat, session or tab: back where it came from)
  const booted = useRef(false)
  useEffect(() => {
    if (!ready || booted.current || !POP_APP) return
    booted.current = true
    openApp(POP_APP)
    if (POP_APP.type === 'web') setLayout('full') // a tab's window is the page
  }, [ready, openApp])

  const stopAll = useCallback(async () => {
    setSettings((s) => ({ ...s, halted: true }))
    try { await api.stopAll() } catch (e) { setSettings((s) => ({ ...s, halted: false })); throw e }
    await refreshSettings().catch(() => {})
  }, [refreshSettings])
  const resume = useCallback(async () => {
    setSettings((s) => ({ ...s, halted: false }))
    try { await api.resume() } catch (e) { setSettings((s) => ({ ...s, halted: true })); throw e }
    // E29: routines stay paused after Resume; offer back only the ones Stop all paused.
    const n = (await api.routines().catch(() => [] as Routine[])).filter((r) => r.paused && r.pausedBy === 'halt').length
    if (n > 0 && await askConfirm({ title: `Resume ${n} routine${n === 1 ? '' : 's'} paused by Stop all?`, body: 'Routines you paused yourself stay paused.', confirmLabel: `Resume ${n} routine${n === 1 ? '' : 's'}` })) await api.resumeHaltPaused().catch(() => {})
    await refreshSettings().catch(() => {})
  }, [refreshSettings])

  // Global shortcuts: ⌘T and ⌘N New tab, ⌘K open anything, ⌘, settings, ⌘. stop current run, ⌘⌥⇧D Dev mode (ctrl on non-mac).
  const advRef = useRef(devMode)
  advRef.current = devMode
  const setAdvRef = useRef(setDevMode)
  setAdvRef.current = setDevMode
  // One path for the ⌘⌥⇧D keydown, the View menu item (main sends navigate 'dev:toggle') and /dev.
  const toggleDevMode = () => { const on = !advRef.current; void setAdvRef.current(on).catch(() => {}) }
  const toggleRef = useRef(toggleDevMode)
  toggleRef.current = toggleDevMode
  useEffect(() => {
    const off = on('toggle-dev', () => toggleRef.current())
    window.desktop.onNavigate?.((v) => { if (v === 'dev:toggle') toggleRef.current(); else if (v === 'rail:toggle') toggleRail(true); else if (v === 'browser:window' || v === 'browser:private-window') emit('new-window', { private: v === 'browser:private-window' }); else if (v === 'history:open') emit('open-history'); else if (v === 'downloads:open') emit('open-downloads'); else if (v === 'taskmanager:open') emit('open-task-manager'); else if (v === 'waiting:open') emit('open-waiting'); else if (v === 'update:open') emit('open-update'); else if (v.startsWith('bookmarks:')) { const [, act, ...u] = v.split(':'); emit('bookmarks', { act, ...(u.length ? { url: u.join(':') } : {}) }) } }) // the Bookmarks menu: bookmarks:manager, :star-front, :all, :bar, :open:<url>
    return off
  }, [])
  useEffect(() => {
    if (!ready) return
    const mac = window.desktop.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      if ((mac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.altKey && e.code === 'KeyD') { e.preventDefault(); toggleDevMode(); return }
      // ⌘⌥A opens the theme picker, ⌘⌥⇧A cycles System / Light / Dark, both rebindable.
      const tc = chordOf(e, mac), tb = effective(settingsRef.current.keybindings ?? [])
      if (tc && tc === tb.theme?.key) { e.preventDefault(); if (!e.repeat && !document.querySelector(MODAL)) emit('theme-picker'); return }
      if (tc && tc === tb.themeeditor?.key) { e.preventDefault(); if (!e.repeat && !document.querySelector(MODAL)) { const s = settingsRef.current; emit('navigate', 'settings:appearance'); openThemeEditor(isCustomThemeId(s.theme) ? s.theme : 'new') } return }
      if (tc && tc === tb.themerescue?.key) { e.preventDefault(); if (!e.repeat) void patchRef.current(rescuePatch(settingsRef.current)).catch(() => {}); return }
      if (tc && tc === tb.thememode?.key) { e.preventDefault(); if (!e.repeat) { const s = settingsRef.current; void patchRef.current(modePatch(s, nextMode(themeMode(s.theme)))).catch(() => {}) } return }
      if (tc && tc === tb.popout?.key) { // ⌘⌥O: the front web or coding tab, else this chat, in its own window
        e.preventDefault()
        if (!e.repeat && !document.querySelector(MODAL)) { const st = stageGet(), bot = agentsRef.current.find((a) => a.id === selectedIdRef.current); if (!popOutFront(st.items.find((i) => i.id === st.current), bot, (id) => void closeItem(id, { agents: agentsRef.current, toast: showToast }).catch(notifyError))) showToast(tl('A window of its own needs the desktop app.')) }
        return
      }
      if ((mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && e.altKey && e.code === 'KeyN') { e.preventDefault(); if (!e.repeat && !document.querySelector(MODAL)) emit('new-window', { private: e.shiftKey }); return } // ⌘⌥N a new window, ⌘⌥⇧N a private one
      // ⌘W / ⌘T / ⌘N work from anywhere, editors included (no editor binds them). ⌘W's order is in lib/closeKey.ts.
      if (isCloseKey(e, mac)) { // nothing open above the page and nothing the Stage will close: the window closes (hides, main keeps the app in the tray), like every Mac app
        e.preventDefault()
        if (!e.repeat && !dismissLayer()) { const d = { web: inWebTab(e.target), handled: false }; emit('close-focus', d); if (!d.handled) window.close() }
        return
      }
      const k = appKey(e, mac)
      if (!k && !(((mac ? e.metaKey : e.ctrlKey) && !(mac ? e.ctrlKey : e.metaKey) && !e.altKey && !e.shiftKey) && /^[tnk]$/i.test(e.key))) return
      if (e.key.toLowerCase() === 'k' && !inEditor(e)) { e.preventDefault(); if (!e.repeat && !modalOpen()) emit('omnibox') } // ⌘K: open anything (components/Omnibox.tsx)
      else if (e.key.toLowerCase() === 'k') return // ⌘K is the link key inside an editor
      else if (e.key.toLowerCase() === 't' || e.key.toLowerCase() === 'n') { // ⌘T and ⌘N: the New tab
        if (document.querySelector(MODAL)) return // a dialog, menu or the palette is open: stand down like KeyNav
        e.preventDefault()
        if (e.repeat) return
        if (viewRef.current.view !== 'chat') { setView('chat'); setTimeout(() => emit('new-tab'), 50) }
        else emit('new-tab')
      }
      else if (k === ',') { if (document.querySelector(MODAL)) return; e.preventDefault(); setView('settings') }
      else if (k === '.') { e.preventDefault(); emit('stop-run') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ready])

  const rulesRef = useRef(settings.keybindings)
  rulesRef.current = settings.keybindings ?? []
  const rulesKey = JSON.stringify(settings.keybindings ?? [])
  useEffect(() => { if (ready) window.desktop?.setChords?.(chordsForMain(JSON.parse(rulesKey))) }, [ready, rulesKey])
  useEffect(() => ready ? installKeyRules(() => rulesRef.current, window.desktop.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)) : undefined, [ready])

  // A chat's passing status and failures are toasts, not grey rows (lib/chatToasts.ts). Only the chat on screen toasts; the rail dot and notifications cover the rest.
  const lastUser = useRef<Record<string, string>>({}) // the owner's last message per Bot, for Try again
  const toasted = useRef(new Set<string>())
  const showPlan = (p: ToastPlan | null, agentId: string) => {
    if (!p || toasted.current.has(p.id)) return
    if (p.kind === 'status') { showToast(p.text, { id: p.id, ms: 6000 }); return }
    toasted.current.add(p.id)
    const text = lastUser.current[agentId]
    const action = p.action === 'settings' ? { label: tl('Open settings'), run: () => navRef.current('settings:models') }
      : p.action === 'retry' && text ? { label: tl('Try again'), run: () => { api.sendPrompt(agentId, text).catch((er) => showError(errText(er))) } } : undefined
    showError(p.text, { key: p.id, ...(action ? { action } : {}) })
  }
  const onScreen = (agentId: string) => viewRef.current.view === 'chat' && viewRef.current.selectedId === agentId

  // One global stream for status/task/routine/machine updates (entries are handled per chat view).
  const seenAt = useRef<Record<string, number>>({})
  const watcher = useRef(unreadWatcher(startedAt.current))
  const connected = useEvents({
    getSince: () => watcher.current.since(),
    activity: !devMode, // Dev mode shows real thinking; telling the server saves the summary calls
    onOpen: () => { void load().catch(() => {}); refetchThreads(); kickOutbox(); refreshPending() }, // not gated on `ready`: a reconnect during boot must still refetch what the stream does not replay
    onMessage: (m) => {
      if (m.channel === 'entry') {
        const e = m.data
        const b = e.body
        if (b.kind === 'approval' || (b.kind === 'widget' && b.pluginId === 'claude-code')) emit('code:update', { agentId: e.agentId }) // a coding card or approval changed: the open coding tab re-reads
        if (b.kind === 'approval') refreshPending() // an ask arrived or was answered (here or elsewhere): the Waiting list and bell follow the event, not the 1.5 s poll
        moments.current.entry(e)
        emit('entry', e) // views that must not hold a stream of their own listen on the bus
        applyLive(chatKey(e.agentId, e.sessionId), e) // a hidden chat shows this at once when it comes back (lib/chatCache); no React state
        const { view: v, selectedId: sel } = viewRef.current
        const flag = watcher.current.flags(e, v === 'chat' ? sel : null)
        seenAt.current[e.agentId] = seenAt.current[e.authorAgentId ?? e.agentId] = Date.now()
        const pv = b.kind === 'assistant_text' ? replyText(b) : b.kind === 'user_message' ? b.text : ''
        if ((b.kind === 'user_message' || (b.kind === 'assistant_text' && !b.held)) && pv) setPreview(e.agentId, pv.slice(0, 400)) // lib/previews: not context state, it changes per frame
        setFailedChats((m) => failedAfter(m, e))
        if (b.kind === 'user_message' && b.initiator === 'user' && b.text.trim()) lastUser.current[e.agentId] = b.text
        showPlan(planEntryToast(e, { viewed: onScreen(e.agentId), inChat: layoutOf(stageGet()) !== 'full' && agentsRef.current.find((a) => a.id === e.agentId)?.currentSessionId === e.sessionId, startedAt: startedAt.current, dev: advRef.current, canRetry: !!lastUser.current[e.agentId] }), e.agentId)
        if (flag) {
          setUnread((u) => (u.has(e.agentId) ? u : new Set(u).add(e.agentId)))
        }
      } else if (m.channel === 'agent') { moments.current.agent(m.data); setAgents((l) => upsertById(l, m.data, (x) => x.id)) }
      else if (m.channel === 'threads') setThreads(m.data.agentId, m.data.threads)
      else if (m.channel === 'activity') { seenAt.current[m.data.agentId] = Date.now(); setActivity((a) => { const { agentId: id, line } = m.data; if (line === null) { if (!(id in a)) return a; const { [id]: _g, ...rest } = a; return rest } return a[id] === line ? a : { ...a, [id]: line } }) }
      else if (m.channel === 'task') setTasks((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'routine') setRoutines((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'canvas') { if (m.data.type !== 'meta') canvasToStage(m.data); canvasSubs.current.forEach((cb) => cb(m.data)) }
      else if (m.channel === 'crews') { setCrews(m.data); setCrewsReady(true) }
      else if (m.channel === 'exchange') setExchanges((c) => mergeExchanges(c, [m.data]))
      else if (m.channel === 'crewfloor') setCrewFloors((f) => ({ ...f, [m.data.crewId]: m.data }))
      else if (m.channel === 'machine') { setMachines((l) => upsertById(l, m.data, (x) => x.machineId)); void revalidateStartCoding(true) }
      else if (m.channel === 'codegit') emit('code:git', m.data) // a session's branch state changed on the server: an open Details panel re-reads git
      else if (m.channel === 'stageopen') emit('stage:open', m.data) // an agent opened a tab (plugins/showtab)
      else if (m.channel === 'agentpage') agentPageOpened(m.data) // a Bot or coding session opened a browser page
      else if (m.channel === 'notice') showPlan(planNoticeEvent(m.data, onScreen(m.data.agentId)), m.data.agentId)
      else if (m.channel === 'settings') { prefetchStartCoding(); if (patching.current) missed.current = true; else setSettings((cur) => sameSettings(cur, { ...DEFAULT_SETTINGS, ...m.data })) }
    },
  }, [ready, devMode])
  // Offline = the stream is down for 3 s (not at boot, where the splash covers it).
  const [offline, setOffline] = useState(false)
  const authExpired = useSyncExternalStore(subscribeAuth, isAuthExpired)
  useEffect(() => {
    if (connected || !ready) { setOffline(false); return }
    const t = setTimeout(() => setOffline(true), 3000)
    return () => clearTimeout(t)
  }, [connected, ready])

  const patchSettings = useCallback<AppState['patchSettings']>(async (patch) => { // sends only the patch: a whole-object PUT would revert writes other clients/endpoints made meanwhile
    setSettings(mergeSettingsPatch(settingsRef.current, patch))
    patching.current++
    try {
      const s = await api.patchSettings(patch)
      if (patching.current === 1) setSettings((cur) => sameSettings(cur, { ...DEFAULT_SETTINGS, ...s })) // the last in flight carries every earlier patch
    } catch (e) { missed.current = true; throw e } // optimistic state may be wrong: resync below, callers still see the failure
    finally {
      if (!--patching.current && missed.current) { missed.current = false; void refreshSettings().catch(() => {}) }
    }
  }, [refreshSettings])
  patchRef.current = patchSettings

  const openTab = useCallback<AppState['openTab']>((item, agentId, opts) => {
    const id = agentId ?? selectedIdRef.current ?? (agentsRef.current.find((a) => a.isMain) ?? agentsRef.current[0])?.id
    if (!id) return
    openItem(htmlPageItem(item, id) ?? itemFor(item, id), opts) // an HTML file opens as a web page (lib/htmlPage.ts)
    if (opts?.focus !== false) select(id)
  }, [select]) // stable: effects that depend on it (SessionAutoOpen) must not re-run on every context change
  const openBeside = useCallback<AppState['openBeside']>((item, agentId) => openTab(item, agentId), [openTab])
  const openInLibrary = useCallback<AppState['openInLibrary']>((item, agentId, opts) => openTab({ ...item, version: undefined }, agentId, opts), [openTab])
  const eventAt = useCallback((id: string) => seenAt.current[id], [])
  const refreshAgents = useCallback(async () => setAgents(await api.agents()), [])
  const refreshRoutines = useCallback(async () => setRoutines(await api.routines()), [])
  const patchAgent = useCallback((id: string, patch: Partial<Agent>) => setAgents((l) => l.map((a) => (a.id === id ? { ...a, ...patch } : a))), [])
  const removeAgent = useCallback((id: string) => setAgents((l) => l.filter((a) => a.id !== id)), [])

  const value = useMemo<AppState>(() => ({
    toast: showToast,
    agents, crews, crewsReady, setCrews, crewFloors, exchanges, mutedPairs, loadExchanges, setMutedPairs, tasks, routines, machines, instance, settings,
    reloadSettings: refreshSettings,
    patchSettings,
    activity, devMode, setDevMode, page, setPage,
    focusEntry, setFocusEntry, openHref,
    halted: settings.halted === true,
    stopAll, resume,
    offline, authExpired, eventAt,
    unread, failedChats, markRead, navigate,
    selectedId,
    selected: agents.find((a) => a.id === selectedId) ?? null,
    selectedCrew: crews.crews.find((c) => c.id === selectedId),
    select,
    view, setView,
    openTab, openBeside, openInLibrary,
    subscribeCanvas,
    editor, setEditor,
    refreshAgents, refreshRoutines, removeAgent, patchAgent,
    agentName: (id) => nameForId(agents, crews.crews, id),
  }), [agents, crews, crewsReady, crewFloors, focusEntry, openHref, exchanges, mutedPairs, loadExchanges, tasks, routines, machines, instance, settings, selectedId, view, editor, offline, authExpired, unread, failedChats, activity, devMode, setDevMode, page, setPage, select, navigate, stopAll, resume, markRead, subscribeCanvas, patchSettings, openTab, openBeside, openInLibrary, eventAt, refreshAgents, refreshRoutines, removeAgent, patchAgent, refreshSettings, timeTick])
  besideRef.current = openBeside
  // #mock only: lets the screenshot hook open each viewer fixture in the side panel
  useEffect(() => { if (isMock()) (window as unknown as { __openMock?: AppState['openBeside'] }).__openMock = openBeside }, [openBeside])

  if (error) {
    return (
      <div className="splash" role="alert">
        <h1>{tl('Can\'t reach the server')}</h1>
        <p>{error}</p>
        <Button onClick={boot} variant="primary">{tl('Retry')}</Button>
      </div>
    )
  }
  return (
    <>
      {ready && <Ctx.Provider value={value}><Fragment key={locale}>{children}</Fragment></Ctx.Provider>}
      <ToastLayer />
      {splash && (
        <div className={`splash-over${ready ? ' leaving' : ''}`} role="status" aria-busy={!ready}>
          <BoathouseMark size={72} motion="launch" />
          <p>{tl('Starting Tabs…')}</p>
        </div>
      )}
    </>
  )
}
