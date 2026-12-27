import type { FieldsContribution } from './fieldExtensions'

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
  /** Sort key among surfaces of one place (lower first; default 0). */
  order?: number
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
  /** Plugin ids that must be enabled for this plugin's screens, settings and More entry to show (it extends them). */
  requires?: string[]
  screens?: ScreenContribution[]
  settings?: SettingsContribution[]
  more?: MoreContribution
  /** Behaviour added to text fields (see fieldExtensions.ts). */
  fields?: FieldsContribution[]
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
  fields: (FieldsContribution & { pluginId: string })[]
  main: { pluginId: string; ipc: boolean; shortcuts: boolean; windows: boolean }[]
}

const empty = (): PluginSnapshot => ({ enabled: [], screens: [], settings: [], more: [], fields: [], main: [] })

/** Slots the shell no longer draws, with what to use instead (the rail foot is three fixed buttons: LG-RAIL). */
export const RETIRED_SLOTS: Record<string, string> = {
  'rail-nav': 'The rail foot is only New Bot, Library and Settings. Use a Settings page, the More menu or the `shell` slot instead.',
  'chat-status': 'What a chat waits on is one row above its message box (plugins/workers). Use the `chat-dock` slot, which sits there.',
}
/** The Dev mode console warning for a plugin that registers a retired slot, or null. */
export const retiredSlotWarning = (pluginId: string, slot: string): string | null => (RETIRED_SLOTS[slot] ? `[plugins] "${pluginId}" registers the retired slot "${slot}": it is not drawn. ${RETIRED_SLOTS[slot]}` : null)

/** Register contributions, then `setEnabled` / `sync` to mount and unmount them. `dev` and `warn` are injectable for tests. */
export function createPluginHost(opts: { dev?: () => boolean; warn?: (m: string) => void } = {}) {
  const warned = new Set<string>()
  const dev = opts.dev ?? (() => { try { return (localStorage.getItem('boathouse.dev') ?? localStorage.getItem('boathouse.tweaker')) === '1' } catch { return false } })
  const warn = opts.warn ?? ((m: string) => console.warn(m))
  const defs = new Map<string, DesktopPlugin>()
  const enabled = new Set<string>()
  const stops = new Map<string, Stop[]>()
  const listeners = new Set<() => void>()
  let snap = empty()

  function build(): PluginSnapshot {
    const screens: PluginSnapshot['screens'] = []
    const settings: PluginSnapshot['settings'] = []
    const more: PluginSnapshot['more'] = []
    const fields: PluginSnapshot['fields'] = []
    const main: PluginSnapshot['main'] = []
    const on: string[] = []
    for (const [id, d] of defs) {
      if (!enabled.has(id)) continue
      on.push(id)
      main.push({ pluginId: id, ipc: !!d.ipc, shortcuts: !!d.shortcuts, windows: !!d.windows })
      if (d.requires?.some((r) => !enabled.has(r))) continue
      for (const s of d.screens ?? []) {
        screens.push({ ...s, pluginId: id })
        const w = retiredSlotWarning(id, s.slot)
        if (w && !warned.has(`${id}:${s.slot}`) && dev()) { warned.add(`${id}:${s.slot}`); warn(w) }
      }
      for (const s of d.settings ?? []) settings.push({ ...s, pluginId: id })
      if (d.more) more.push({ ...d.more, pluginId: id })
      for (const f of d.fields ?? []) fields.push({ ...f, pluginId: id })
    }
    return { enabled: on, screens, settings, more, fields, main }
  }
  function publish() {
    snap = build()
    for (const l of listeners) l()
  }
  function setEnabled(id: string, on: boolean) {
    const d = defs.get(id)
    if (!d || on === enabled.has(id)) return
    if (on) {
      // The plugin is recorded before its hooks run and each stop is kept as it arrives, so a hook that throws leaves nothing unstoppable and never aborts the sync of the others.
      const bag: Stop[] = []
      stops.set(id, bag)
      enabled.add(id)
      for (const k of HOOKS) {
        try {
          const stop = d[k]?.()
          if (stop) bag.push(stop)
        } catch (e) { console.error(`[plugin ${id}] ${k} failed:`, e) }
      }
    } else {
      const bag = stops.get(id) ?? []
      stops.delete(id)
      enabled.delete(id)
      for (let i = bag.length - 1; i >= 0; i--) {
        try { bag[i]!() } catch (e) { console.error(`[plugin ${id}] stop failed:`, e) }
      }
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





/** Server plugins whose enabled state owns the coding desktop contributions. */
export const CODING_SERVER_IDS = ['claude-code', 'code'] as const


/**
 * Desktop plugin ids to mount. Coding is on only while every coding server plugin is on.
 */
export function enabledDesktopIds(registered: readonly string[], disabled: readonly string[]): string[] {
  const off = new Set(disabled)
  const codingOn = CODING_SERVER_IDS.every((id) => !off.has(id))
  return registered.filter((id) => (id === 'coding' ? codingOn : !off.has(id)))
}


/** Panels for one slot. Every enabled plugin's panel stays; */
export function panelsIn(snap: PluginSnapshot, slot: string) {
  return snap.screens.filter((s) => s.kind === 'panel' && s.slot === slot)
}

