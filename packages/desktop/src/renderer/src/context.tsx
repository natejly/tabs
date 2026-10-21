import { DEFAULT_SETTINGS, EMPTY_LAYOUT, type Agent, type InboxItem, type Machine, type Routine, type SectionsState, type Settings, type Task } from '@grokbot/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { api, errText, getConnection } from './api'
import { emit } from './lib/bus'
import { upsertById } from './lib/entries'
import { applyInbox, parseHref, unreadCount } from './lib/inbox'
import { isMock, mockInboxSink } from './lib/mock'
import { panelsReducer, type PanelAction, type PanelItem, type PanelState, tabKey } from './lib/panel'
import { SETTINGS_PAGES, VIEWS, settingsPage, type SettingsPage, type View } from './lib/nav'
import { useEvents } from './useEvents'

export type { View }
export interface BotEvent { event: 'finished' | 'failed'; at: number }
export type CanvasMsg = { type: 'updated'; id: string; version: number } | { type: 'deleted'; id: string }
export type BotEditorState = null | { mode: 'bot' | 'room'; agent?: Agent; /** New Bot / group chat created inside this section. */ sectionId?: string }

interface AppState {
  agents: Agent[]
  /** Rail folders and order (sections plugin). `setSections` is the optimistic update. */
  sections: SectionsState
  setSections(s: SectionsState): void
  tasks: Task[]
  routines: Routine[]
  machines: Machine[]
  settings: Settings
  saveSettings(s: Settings): Promise<void>
  /** Shallow-merges onto the latest settings and saves (PUT whole object). */
  patchSettings(patch: Partial<Settings>): Promise<void>
  /** Desktop-local display preference (main/local-settings.ts). */
  /** Desktop-local: reveals the advanced Settings sections. */
  advancedMode: boolean
  setAdvancedMode(on: boolean): Promise<void>
  /** Settings section to scroll to once; Settings clears it. */
  /** Selected Settings page (remembered across launches). */
  page: SettingsPage
  setPage(p: SettingsPage): void
  /** Agent inbox rows (archived included) and the unread count behind the rail bell. */
  inbox: InboxItem[]
  inboxUnread: number
  /** Chat entry to scroll to and highlight once its Bot's transcript has loaded; Chat clears it. */
  focusEntry: { agentId: string; entryId: string } | null
  setFocusEntry(f: { agentId: string; entryId: string } | null): void
  /** Open an inbox item's `chat/<agentId>?entry=<entryId>` link. */
  openHref(href: string): void
  halted: boolean
  stopAll(): Promise<void>
  resume(): Promise<void>
  waitingCount: number
  unread: Set<string>
  /** Last settled-turn outcome per Bot (drives the avatar's finished / failed reaction). */
  botEvents: Record<string, BotEvent>
  markRead(id: string): void
  switcherOpen: boolean
  setSwitcherOpen(open: boolean): void
  /** 'chat' | 'chat:<agentId>' | 'tasks' | 'routines' | 'library' | 'apps' | 'settings' | 'settings:<page>' | 'usage' | 'activity' (the last three open Settings at that page) */
  navigate(view: string): void
  selectedId: string | null
  selected: Agent | null
  select(id: string): void
  view: View
  setView(v: View): void
  /** Side-panel tab state per Bot; survives leaving the chat view. */
  panels: Record<string, PanelState>
  panelDispatch(agentId: string, a: PanelAction): void
  /** Select that Bot's chat and open the item in its side panel. */
  /** Open a doc/canvas in the side panel beside its Bot's chat (agentId omitted: selected Bot, else main). */
  openBeside(item: PanelItem, agentId?: string): void
  /** Canvas SSE events (lossless, unlike state). Returns unsubscribe. */
  subscribeCanvas(cb: (m: CanvasMsg) => void): () => void
  editor: BotEditorState
  setEditor(e: BotEditorState): void
  refreshAgents(): Promise<void>
  removeAgent(id: string): void
  agentName(id?: string): string
}

const Ctx = createContext<AppState | null>(null)
/** The doc/canvas/file currently shown in this Bot's side panel; the composer sends it with each message as "owner is viewing X vN". */
export const useActivePanelItem = (agentId: string): PanelItem | null => {
  const s = useApp().panels[agentId]
  return s?.tabs.find((t) => tabKey(t) === s.active) ?? null
}
export const useApp = (): AppState => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [agents, setAgents] = useState<Agent[]>([])
  const [sections, setSections] = useState<SectionsState>({ sections: [], layout: EMPTY_LAYOUT })
  const [tasks, setTasks] = useState<Task[]>([])
  const [routines, setRoutines] = useState<Routine[]>([])
  const [machines, setMachines] = useState<Machine[]>([])
  const [inbox, setInbox] = useState<InboxItem[]>([])
  const [focusEntry, setFocusEntry] = useState<{ agentId: string; entryId: string } | null>(null)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<View>('chat')
  const [panels, dispatchPanels] = useReducer(panelsReducer, {})
  const panelDispatch = useCallback((agentId: string, a: PanelAction) => dispatchPanels({ agentId, a }), [])
  const canvasSubs = useRef(new Set<(m: CanvasMsg) => void>())
  const [editor, setEditor] = useState<BotEditorState>(null)
  const [unread, setUnread] = useState<Set<string>>(() => new Set())
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [botEvents, setBotEvents] = useState<Record<string, BotEvent>>({})
  const [advancedMode, setAdvancedModeState] = useState(false)
  const [page, setPageState] = useState<SettingsPage>(() => {
    try { return SETTINGS_PAGES.find((p) => p === localStorage.getItem('settings-page')) ?? 'general' } catch { return 'general' }
  })
  const setPage = useCallback((p: SettingsPage) => { setPageState(p); try { localStorage.setItem('settings-page', p) } catch { /* private mode */ } }, [])
  const startedAt = useRef(Date.now())
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const agentsRef = useRef(agents)
  agentsRef.current = agents
  const viewRef = useRef({ view, selectedId })
  viewRef.current = { view, selectedId }

  const load = useCallback(async () => {
    const [a, t, r, m, s, sec] = await Promise.all([api.agents(), api.tasks(), api.routines(), api.machines(), api.settings(), api.sections().catch(() => null)])
    if (sec) setSections(sec)
    setAgents(a); setTasks(t); setRoutines(r); setMachines(m); setSettings({ ...DEFAULT_SETTINGS, ...s })
    api.inbox().then((r) => setInbox(r.items)).catch(() => {}) // older servers have no inbox
    setSelectedId((cur) => cur && a.some((x) => x.id === cur) ? cur : (a.find((x) => x.isMain) ?? a[0])?.id ?? null)
  }, [])

  const boot = useCallback(() => {
    setError(null)
    getConnection().then(load).then(() => setReady(true)).catch((e) => setError(errText(e)))
  }, [load])
  useEffect(boot, [boot])
  // Keep the error splash up while retrying quietly (remote server down at startup).
  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => { getConnection().then(load).then(() => { setReady(true); setError(null) }).catch((e) => setError(errText(e))) }, 3000)
    return () => clearTimeout(t)
  }, [error, load])

  useEffect(() => { window.desktop.getAdvancedMode?.().then(setAdvancedModeState).catch(() => {}) }, [])
  const setAdvancedMode = useCallback(async (on: boolean) => {
    setAdvancedModeState(on)
    try { await window.desktop.setAdvancedMode(on) } catch (e) { setAdvancedModeState(!on); throw e }
  }, [])

  // 'system' resolves via prefers-color-scheme, which main points at the OS (nativeTheme.themeSource).
  useEffect(() => {
    window.desktop.setTheme?.(settings.theme).catch(() => {})
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = settings.theme === 'system' ? (mq.matches ? 'dark' : 'light') : settings.theme }
    apply()
    if (settings.theme !== 'system') return
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings.theme])

  const refreshSettings = useCallback(async () => {
    const s = await api.settings()
    setSettings({ ...DEFAULT_SETTINGS, ...s })
  }, [])
  // While halted, poll so the banner clears if resumed from elsewhere.
  useEffect(() => {
    if (!ready || !settings.halted) return
    const t = setInterval(() => { void refreshSettings().catch(() => {}) }, 20_000)
    return () => clearInterval(t)
  }, [ready, settings.halted, refreshSettings])

  const markRead = useCallback((id: string) => {
    setUnread((u) => { if (!u.has(id)) return u; const n = new Set(u); n.delete(id); return n })
    if (agentsRef.current.find((a) => a.id === id)?.markedUnread) api.updateAgent(id, { markedUnread: false }).catch(() => {})
  }, [])
  const select = useCallback((id: string) => { setSelectedId(id); setView('chat'); markRead(id) }, [markRead])
  useEffect(() => { if (view === 'chat' && selectedId) markRead(selectedId) }, [view, selectedId, markRead])

  useEffect(() => { if (isMock()) { mockInboxSink((m) => setInbox((l) => applyInbox(l, m))); return () => mockInboxSink(null) } }, [])
  const openHref = useCallback((href: string) => {
    const t = parseHref(href)
    if (!t) return
    if (t.entryId) setFocusEntry({ agentId: t.agentId, entryId: t.entryId })
    select(t.agentId)
  }, [select])

  const inboxRef = useRef(inbox)
  inboxRef.current = inbox
  /** `inbox/<id>` (phone link): open that item's card in its chat, scrolled and flashed; the inbox page if it is gone. */
  const openInboxItem = useCallback(async (raw: string) => {
    let id = raw
    try { id = decodeURIComponent(raw) } catch { /* keep raw */ }
    const item = inboxRef.current.find((i) => i.id === id) ?? (await api.inbox().catch(() => null))?.items.find((i) => i.id === id)
    if (!item) return setView('inbox')
    if (!item.read) api.inboxRead(item.id, true).catch(() => {})
    openHref(item.href)
  }, [openHref])
  const navigate = useCallback((target: string) => {
    if (target.startsWith('inbox/') && target.length > 6) return void openInboxItem(target.slice(6))
    if (target.startsWith('chat:')) return select(target.slice(5))
    if (target === 'chat') {
      const a = agentsRef.current
      const main = a.find((x) => x.isMain) ?? a[0]
      return main ? select(main.id) : setView('chat')
    }
    const p = settingsPage(target)
    if (p) { setPage(p); return setView('settings') }
    if ((VIEWS as readonly string[]).includes(target)) setView(target as View)
  }, [select, setPage, openInboxItem])
  const navRef = useRef(navigate)
  navRef.current = navigate
  useEffect(() => { window.desktop.onNavigate?.((v) => navRef.current(v)) }, [])

  const stopAll = useCallback(async () => {
    setSettings((s) => ({ ...s, halted: true }))
    try { await api.stopAll() } catch (e) { setSettings((s) => ({ ...s, halted: false })); throw e }
    await refreshSettings().catch(() => {})
  }, [refreshSettings])
  const resume = useCallback(async () => {
    setSettings((s) => ({ ...s, halted: false }))
    try { await api.resume() } catch (e) { setSettings((s) => ({ ...s, halted: true })); throw e }
    await refreshSettings().catch(() => {})
  }, [refreshSettings])

  // Global shortcuts: ⌘K switcher, ⌘N new conversation, ⌘, settings, ⌘. stop current run (ctrl on non-mac).
  useEffect(() => {
    if (!ready) return
    const mac = window.desktop.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return
      if (e.key === 'k') { e.preventDefault(); setSwitcherOpen((o) => !o) }
      else if (e.key === 'n') {
        e.preventDefault()
        if (viewRef.current.view !== 'chat') { setView('chat'); setTimeout(() => emit('new-conversation'), 50) }
        else emit('new-conversation')
      }
      else if (e.key === ',') { e.preventDefault(); setView('settings') }
      else if (e.key === '.') { e.preventDefault(); emit('stop-run') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ready])

  // One global stream for status/task/routine/machine updates (entries are handled per chat view).
  useEvents({
    onOpen: () => { if (ready) void load().catch(() => {}) },
    onMessage: (m) => {
      if (m.channel === 'entry') {
        const e = m.data
        const b = e.body
        const ev = b.kind === 'error' ? 'failed' : (b.kind === 'assistant_text' && !b.streaming && !b.held) || (b.kind === 'routine_report' && !b.held) ? 'finished' : null
        if (ev && e.createdAt >= startedAt.current - 10_000) setBotEvents((m) => ({ ...m, [e.agentId]: { event: ev, at: e.createdAt } }))
        const notable = (b.kind === 'assistant_text' && !b.streaming && !b.held) || (b.kind === 'routine_report' && !b.held) || b.kind === 'error' || (b.kind === 'approval' && b.status === 'pending')
        const { view: v, selectedId: sel } = viewRef.current
        if (notable && e.createdAt >= startedAt.current && !(v === 'chat' && sel === e.agentId)) {
          setUnread((u) => (u.has(e.agentId) ? u : new Set(u).add(e.agentId)))
        }
      } else if (m.channel === 'agent') setAgents((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'task') setTasks((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'routine') setRoutines((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'canvas') { dispatchPanels({ a: m.data.type === 'updated' ? { t: 'updated', id: m.data.id, version: m.data.version } : { t: 'deleted', id: m.data.id } }); canvasSubs.current.forEach((cb) => cb(m.data)) }
      else if (m.channel === 'inbox') setInbox((l) => applyInbox(l, m.data))
      else if (m.channel === 'sections') setSections(m.data)
      else if (m.channel === 'machine') setMachines((l) => upsertById(l, m.data, (x) => x.machineId))
    },
  }, [ready])

  const value = useMemo<AppState>(() => ({
    agents, sections, setSections, tasks, routines, machines, settings,
    saveSettings: async (s) => { setSettings(s); setSettings({ ...DEFAULT_SETTINGS, ...(await api.saveSettings(s)) }) },
    patchSettings: async (patch) => {
      const next = { ...settingsRef.current, ...patch }
      setSettings(next)
      setSettings({ ...DEFAULT_SETTINGS, ...(await api.saveSettings(next)) })
    },
    advancedMode, setAdvancedMode, page, setPage,
    inbox, inboxUnread: unreadCount(inbox), focusEntry, setFocusEntry, openHref,
    halted: settings.halted === true,
    stopAll, resume,
    waitingCount: agents.filter((a) => a.status === 'waiting').length,
    unread, botEvents, markRead, switcherOpen, setSwitcherOpen, navigate,
    selectedId,
    selected: agents.find((a) => a.id === selectedId) ?? null,
    select,
    view, setView,
    panels, panelDispatch,
    openBeside: (item, agentId) => {
      const id = agentId ?? selectedId ?? (agents.find((a) => a.isMain) ?? agents[0])?.id
      if (!id) return
      dispatchPanels({ agentId: id, a: { t: 'open', item } }); select(id)
    },
    subscribeCanvas: (cb) => { canvasSubs.current.add(cb); return () => { canvasSubs.current.delete(cb) } },
    editor, setEditor,
    refreshAgents: async () => setAgents(await api.agents()),
    removeAgent: (id) => setAgents((l) => l.filter((a) => a.id !== id)),
    agentName: (id) => agents.find((a) => a.id === id)?.name ?? 'Bot',
  }), [agents, sections, tasks, routines, machines, inbox, focusEntry, openHref, settings, selectedId, view, panels, panelDispatch, editor, unread, botEvents, advancedMode, setAdvancedMode, page, setPage, switcherOpen, select, navigate, stopAll, resume, markRead])
  // #mock only: lets the screenshot hook open each viewer fixture in the side panel
  useEffect(() => { if (isMock()) (window as unknown as { __openMock?: AppState['openBeside'] }).__openMock = value.openBeside }, [value])

  if (error) {
    return (
      <div className="splash" role="alert">
        <h1>Can't reach the server</h1>
        <p>{error}</p>
        <button className="btn primary" onClick={boot}>Retry</button>
      </div>
    )
  }
  if (!ready) {
    return (
      <div className="splash" role="status" aria-busy="true">
        <span className="spinner" aria-hidden="true" />
        <p>Starting Boathouse…</p>
      </div>
    )
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
