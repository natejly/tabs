/// <reference types="vite/client" />
import type { Entry } from '@boathouse/protocol'
import type { FC, ReactNode } from 'react'
import type { SetupSection } from './onboarding/sections/types'
import { panelsIn } from '../lib/pluginHost'
import { useDesktopPlugins, usePluginSync } from '../lib/useDesktopPlugins'
import { MoreRows, MoreSec, Sec } from '../pages/common'

type PanelProps = { agentId?: string; /** The chat-status row's phase (plugins/avatar/mood.ts rowMood). */ mood?: 'thinking' | 'working'; /** The `chat-top` slot: the open thread's entries, its session and whether it is running. */ thread?: { entries: Entry[]; sessionId: string; busy: boolean } }
type Surf = { panels?: Record<string, FC<PanelProps>>; settingsSections?: Record<string, FC>; routeMeters?: Record<string, FC>; setupSections?: Record<string, SetupSection> }
// plugins/<id>/surfaces.tsx exports `panels` / `settingsSections` / `routeMeters` / `setupSections`; no edit here to add a plugin's.
const surfaces = Object.entries(import.meta.glob<Surf>('../plugins/*/surfaces.tsx', { eager: true })).map(([path, m]) => [/plugins\/([^/]+)\/surfaces\.tsx$/.exec(path)![1]!, m] as const)
const PANEL: Record<string, Record<string, FC<PanelProps>>> = Object.fromEntries(surfaces.flatMap(([id, m]) => (m.panels ? [[id, m.panels]] : [])))
const SETTING: Record<string, Record<string, FC>> = Object.fromEntries(surfaces.flatMap(([id, m]) => (m.settingsSections ? [[id, m.settingsSections]] : [])))
const METER: [string, Record<string, FC>][] = surfaces.flatMap(([id, m]) => (m.routeMeters ? [[id, m.routeMeters] as [string, Record<string, FC>]] : []))

const SETUP: [string, SetupSection[]][] = surfaces.flatMap(([id, m]) => (m.setupSections ? [[id, Object.values(m.setupSections)] as [string, SetupSection[]]] : []))

/** The setup page rows of enabled plugins. */
export function useSetupSections(): SetupSection[] {
  const on = new Set(useDesktopPlugins().enabled)
  return SETUP.flatMap(([id, rows]) => (on.has(id) ? rows : []))
}

/** Keeps the desktop plugin registry in step with the server's enabled plugins; renders the shell unchanged. */
export function PluginSyncGate({ children }: { children: ReactNode }) {
  usePluginSync()
  return <>{children}</>
}

/** Every enabled panel in the slot. */
export function PluginPanels({ slot, agentId, mood, thread, fallback, pick }: { slot: string; agentId?: string; mood?: 'thinking' | 'working'; thread?: PanelProps['thread']; /** Shown when no enabled plugin has a panel in the slot. */ fallback?: ReactNode; /** Only the panels this accepts (the rail foot splits the bell from the rest). */ pick?: (s: { pluginId: string; id: string }) => boolean }) {
  const panels = panelsIn(useDesktopPlugins(), slot).filter((s) => PANEL[s.pluginId]?.[s.id] && (!pick || pick(s)))
  if (!panels.length) return <>{fallback}</>
  return <>{panels.map((s) => {
    const C = PANEL[s.pluginId]![s.id]!
    return <C key={`${s.pluginId}:${s.id}`} agentId={agentId} mood={mood} thread={thread} />
  })}</>
}

/** How many enabled panels in the slot pass `pick`. */
export function usePanelCount(slot: string, pick: (s: { pluginId: string; id: string }) => boolean): number {
  return panelsIn(useDesktopPlugins(), slot).filter((s) => PANEL[s.pluginId]?.[s.id] && pick(s)).length
}

export function PluginSettings({ place }: { place: string }) {
  const rows = useDesktopPlugins().settings.filter((s) => s.place === place)
  return <>{rows.map((s) => {
    const C = SETTING[s.pluginId]?.[s.id]
    return C ? <C key={`${s.pluginId}:${s.id}`} /> : null
  })}</>
}

/** A titled Settings section for a place, hidden while no enabled plugin contributes to it. Surfaces in `morePlace` come last, under the section's one collapsed More toggle (it is always the card's final row, whatever other plugins add above it). */
export function Placed({ title, place, setting, morePlace, split }: { title: string; place: string; /** Registry id of the whole section. */ setting?: string; morePlace?: string; /** One Sec per surface, titled by the surface's own `title`; `morePlace` rows then get the page's own trailing More section. */ split?: boolean }) {
  const settings = useDesktopPlugins().settings
  const n = settings.filter((s) => s.place === place).length
  const more = morePlace ? settings.filter((s) => s.place === morePlace).length : 0
  if (n + more === 0) return null
  if (split) {
    const mine = settings.filter((s) => s.place === place).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    return <>{mine.map((s) => {
      const C = SETTING[s.pluginId]?.[s.id]
      return C ? <Sec key={`${s.pluginId}:${s.id}`} title={s.title}><C /></Sec> : null
    })}{more > 0 && <MoreSec><PluginSettings place={morePlace!} /></MoreSec>}</>
  }
  return <Sec title={title} setting={setting}><PluginSettings place={place} />{more > 0 && <MoreRows><PluginSettings place={morePlace!} /></MoreRows>}</Sec>
}

/** What enabled plugins show under a model-picker route (usage bars, say), keyed by the picker's route key. */
export function RouteMeter({ route }: { route: string }) {
  const on = new Set(useDesktopPlugins().enabled)
  return <>{METER.filter(([id, m]) => on.has(id) && m[route]).map(([id, m]) => { const C = m[route]!; return <C key={id} /> })}</>
}
