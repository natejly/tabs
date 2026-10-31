export type Stop = () => void

export interface ScreenContribution {
  id: string
  /** `panel` mounts in a slot. `route` is a window hash (`overlay` is `#/overlay`). */
  kind: 'route' | 'panel'
  slot: string
}

export interface SettingsContribution {
  id: string
  title: string
  /** Settings page that renders the section (`general`, `models`). */
  place: string
}

export interface MoreContribution {
  id: string
  label: string
  /** Navigate target. Absent: the More menu opens the plugin's app page. */
  to?: string
}

/** What a desktop plugin adds. Main-process hooks return a function that unregisters them. */
export interface DesktopPlugin {
  id: string
  screens?: ScreenContribution[]
  settings?: SettingsContribution[]
  more?: MoreContribution
  ipc?: () => Stop | void
  shortcuts?: () => Stop | void
  windows?: () => Stop | void
}

const HOOKS = ['windows', 'shortcuts', 'ipc'] as const

export interface PluginSnapshot {
  enabled: string[]
  screens: (ScreenContribution & { pluginId: string })[]
  settings: (SettingsContribution & { pluginId: string })[]
  more: (MoreContribution & { pluginId: string })[]
  main: { pluginId: string; ipc: boolean; shortcuts: boolean; windows: boolean }[]
}

const empty = (): PluginSnapshot => ({ enabled: [], screens: [], settings: [], more: [], main: [] })

/** Register contributions, then `setEnabled` / `sync` to mount and unmount them. */
export function createPluginHost() {
  const defs = new Map<string, DesktopPlugin>()
  const enabled = new Set<string>()
  const stops = new Map<string, Stop[]>()
  const listeners = new Set<() => void>()
  let snap = empty()

  function build(): PluginSnapshot {
    const screens: PluginSnapshot['screens'] = []
    const settings: PluginSnapshot['settings'] = []
    const more: PluginSnapshot['more'] = []
    const main: PluginSnapshot['main'] = []
    const on: string[] = []
    for (const [id, d] of defs) {
      if (!enabled.has(id)) continue
      on.push(id)
      for (const s of d.screens ?? []) screens.push({ ...s, pluginId: id })
      for (const s of d.settings ?? []) settings.push({ ...s, pluginId: id })
      if (d.more) more.push({ ...d.more, pluginId: id })
      main.push({ pluginId: id, ipc: !!d.ipc, shortcuts: !!d.shortcuts, windows: !!d.windows })
    }
    return { enabled: on, screens, settings, more, main }
  }
  function publish() {
    snap = build()
    for (const l of listeners) l()
  }
  function setEnabled(id: string, on: boolean) {
    const d = defs.get(id)
    if (!d || on === enabled.has(id)) return
    if (on) {
      const bag: Stop[] = []
      for (const k of HOOKS) {
        const stop = d[k]?.()
        if (stop) bag.push(stop)
      }
      stops.set(id, bag)
      enabled.add(id)
    } else {
      const bag = stops.get(id) ?? []
      stops.delete(id)
      enabled.delete(id)
      for (let i = bag.length - 1; i >= 0; i--) bag[i]!()
    }
    publish()
  }
  return {
    add(def: DesktopPlugin) {
      const prev = defs.get(def.id)
      if (prev === def) return
      const was = enabled.has(def.id)
      if (was) setEnabled(def.id, false)
      defs.set(def.id, def)
      if (was) setEnabled(def.id, true)
    },
    setEnabled,
    /** Enable exactly these catalog ids (unknown ids are ignored). */
    sync(ids: Iterable<string>) {
      const want = new Set(ids)
      for (const id of defs.keys()) setEnabled(id, want.has(id))
    },
    release() {
      for (const id of [...enabled]) setEnabled(id, false)
    },
    ids: () => [...defs.keys()],
    snapshot: () => snap,
    subscribe(l: () => void) {
      listeners.add(l)
      return () => { listeners.delete(l) }
    },
  }
}

export type PluginHost = ReturnType<typeof createPluginHost>
export const desktopPlugins = createPluginHost()

/** Live voice. The main process adds `ipc` / `shortcuts` / `windows` before enabling. */
export const voiceDesktop: DesktopPlugin = {
  id: 'voice',
  screens: [
    { id: 'host', kind: 'panel', slot: 'shell' },
    { id: 'widget', kind: 'panel', slot: 'chat' },
  ],
  settings: [
    { id: 'voice', title: 'Voice', place: 'voice' },
    { id: 'engines', title: 'Voice engines', place: 'voice-advanced' },
  ],
  more: { id: 'voice', label: 'Voice', to: 'settings:general' },
}

/** Menu-bar pill. A different slot from the voice widget, so enabling it leaves that widget up. */
export const notchDesktop: DesktopPlugin = {
  id: 'notch',
  screens: [{ id: 'host', kind: 'panel', slot: 'shell' }],
  settings: [{ id: 'notch', title: 'Notch', place: 'notch' }],
  more: { id: 'notch', label: 'Notch', to: 'settings:general' },
}

/** Meeting notes. Settings stay on the Meetings app page. The main process adds `ipc` / `shortcuts` / `windows`. */
export const meetingsDesktop: DesktopPlugin = {
  id: 'meetings',
  screens: [
    { id: 'host', kind: 'panel', slot: 'shell' },
    { id: 'overlay', kind: 'route', slot: 'overlay' },
  ],
  more: { id: 'meetings', label: 'Meetings' },
}

/** Chrome logins: its Computer-tab flow is mounted by the Bot's Computer tab; this adds the all-Bots Logins list to Settings. */
export const chromeimportDesktop: DesktopPlugin = {
  id: 'chromeimport',
  settings: [{ id: 'logins', title: 'Logins', place: 'logins' }],
}

/** Server plugins whose enabled state owns the coding desktop contributions. */
export const CODING_SERVER_IDS = ['coding', 'claude-code', 'cursor', 'codex', 'code'] as const

/** Coding sessions. The main process adds `ipc` and does not stop sessions when this turns off. */
export const codingDesktop: DesktopPlugin = {
  id: 'coding',
  screens: [{ id: 'host', kind: 'panel', slot: 'shell' }],
  settings: [], // sessions always open in Terminal; no setting
  more: { id: 'coding', label: 'Coding', to: 'settings:general' },
}

/** Desktop plugin ids to mount. Coding is on only while every coding server plugin is on. */
export function enabledDesktopIds(registered: readonly string[], disabled: readonly string[]): string[] {
  const off = new Set(disabled)
  const codingOn = CODING_SERVER_IDS.every((id) => !off.has(id))
  return registered.filter((id) => (id === 'coding' ? codingOn : !off.has(id)))
}

export const VOICE_THREAD_KEY = 'boathouse.voice.thread'
/** Collapsed until the owner opens it. `1` is the session value for open. */
export const voiceThreadOpen = (stored: string | null): boolean => stored === '1'
export const voiceThreadStored = (open: boolean): string => (open ? '1' : '0')

/** Panels for one slot. Every enabled plugin's panel stays; a notch pill does not replace the voice widget. */
export function panelsIn(snap: PluginSnapshot, slot: string) {
  return snap.screens.filter((s) => s.kind === 'panel' && s.slot === slot)
}
