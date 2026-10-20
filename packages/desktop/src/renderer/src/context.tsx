import { DEFAULT_SETTINGS, type Agent, type Machine, type Routine, type Settings, type Task } from '@grokbot/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, errText, getConnection } from './api'
import { upsertById } from './lib/entries'
import { useEvents } from './useEvents'

export type View = 'chat' | 'tasks' | 'routines' | 'library' | 'settings'
export type BotEditorState = null | { mode: 'bot' | 'room'; agent?: Agent }

interface AppState {
  agents: Agent[]
  tasks: Task[]
  routines: Routine[]
  machines: Machine[]
  settings: Settings
  saveSettings(s: Settings): Promise<void>
  selectedId: string | null
  selected: Agent | null
  select(id: string): void
  view: View
  setView(v: View): void
  libraryDocId: string | null
  openDocument(id: string): void
  editor: BotEditorState
  setEditor(e: BotEditorState): void
  refreshAgents(): Promise<void>
  removeAgent(id: string): void
  agentName(id?: string): string
}

const Ctx = createContext<AppState | null>(null)
export const useApp = (): AppState => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [agents, setAgents] = useState<Agent[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [routines, setRoutines] = useState<Routine[]>([])
  const [machines, setMachines] = useState<Machine[]>([])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<View>('chat')
  const [libraryDocId, setLibraryDocId] = useState<string | null>(null)
  const [editor, setEditor] = useState<BotEditorState>(null)

  const load = useCallback(async () => {
    const [a, t, r, m, s] = await Promise.all([api.agents(), api.tasks(), api.routines(), api.machines(), api.settings()])
    setAgents(a); setTasks(t); setRoutines(r); setMachines(m); setSettings({ ...DEFAULT_SETTINGS, ...s })
    setSelectedId((cur) => cur && a.some((x) => x.id === cur) ? cur : (a.find((x) => x.isMain) ?? a[0])?.id ?? null)
  }, [])

  const boot = useCallback(() => {
    setError(null)
    getConnection().then(load).then(() => setReady(true)).catch((e) => setError(errText(e)))
  }, [load])
  useEffect(boot, [boot])

  useEffect(() => { document.documentElement.dataset.theme = settings.theme }, [settings.theme])

  // One global stream for status/task/routine/machine updates (entries are handled per chat view).
  useEvents({
    onOpen: () => { if (ready) void load().catch(() => {}) },
    onMessage: (m) => {
      if (m.channel === 'agent') setAgents((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'task') setTasks((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'routine') setRoutines((l) => upsertById(l, m.data, (x) => x.id))
      else if (m.channel === 'machine') setMachines((l) => upsertById(l, m.data, (x) => x.machineId))
    },
  }, [ready])

  const value = useMemo<AppState>(() => ({
    agents, tasks, routines, machines, settings,
    saveSettings: async (s) => { setSettings(s); setSettings(await api.saveSettings(s)) },
    selectedId,
    selected: agents.find((a) => a.id === selectedId) ?? null,
    select: (id) => { setSelectedId(id); setView('chat') },
    view, setView,
    libraryDocId,
    openDocument: (id) => { setLibraryDocId(id); setView('library') },
    editor, setEditor,
    refreshAgents: async () => setAgents(await api.agents()),
    removeAgent: (id) => setAgents((l) => l.filter((a) => a.id !== id)),
    agentName: (id) => agents.find((a) => a.id === id)?.name ?? 'Bot',
  }), [agents, tasks, routines, machines, settings, selectedId, view, libraryDocId, editor])

  if (error) {
    return (
      <div className="splash" role="alert">
        <h1>Can't reach the server</h1>
        <p>{error}</p>
        <button className="btn primary" onClick={boot}>Retry</button>
      </div>
    )
  }
  if (!ready) return <div className="splash" aria-busy="true">Starting Boathouse…</div>
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
