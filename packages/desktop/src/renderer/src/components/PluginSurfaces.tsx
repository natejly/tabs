import type { FC, ReactNode } from 'react'
import { panelsIn } from '../lib/pluginHost'
import { useDesktopPlugins, usePluginSync } from '../lib/useDesktopPlugins'
import { Sec } from '../pages/common'
import { Tag } from '../pages/settingRow'
import { TalkProvider } from './TalkProvider'

type PanelProps = { agentId?: string }
type Surf = { panels?: Record<string, FC<PanelProps>>; settingsSections?: Record<string, FC> }
// plugins/<id>/surfaces.tsx exports `panels` / `settingsSections`; no edit here to add a plugin's.
const surfaces = Object.entries(import.meta.glob<Surf>('../plugins/*/surfaces.tsx', { eager: true })).map(([path, m]) => [/plugins\/([^/]+)\/surfaces\.tsx$/.exec(path)![1]!, m] as const)
const PANEL: Record<string, Record<string, FC<PanelProps>>> = Object.fromEntries(surfaces.flatMap(([id, m]) => (m.panels ? [[id, m.panels]] : [])))
const SETTING: Record<string, Record<string, FC>> = Object.fromEntries(surfaces.flatMap(([id, m]) => (m.settingsSections ? [[id, m.settingsSections]] : [])))

/** Wraps the shell so voice can mount and unmount without remounting the chat. */
export function VoiceGate({ children }: { children: ReactNode }) {
  usePluginSync()
  const on = useDesktopPlugins().enabled.includes('voice')
  return <TalkProvider live={on}>{children}</TalkProvider>
}

/** Every enabled panel in the slot. A notch pill is another slot; it does not replace the voice widget. */
export function PluginPanels({ slot, agentId, fallback }: { slot: string; agentId?: string; /** Shown when no enabled plugin has a panel in the slot. */ fallback?: ReactNode }) {
  const panels = panelsIn(useDesktopPlugins(), slot).filter((s) => PANEL[s.pluginId]?.[s.id])
  if (!panels.length) return <>{fallback}</>
  return <>{panels.map((s) => {
    const C = PANEL[s.pluginId]![s.id]!
    return <C key={`${s.pluginId}:${s.id}`} agentId={agentId} />
  })}</>
}

export function PluginSettings({ place }: { place: string }) {
  const rows = useDesktopPlugins().settings.filter((s) => s.place === place)
  return <>{rows.map((s) => {
    const C = SETTING[s.pluginId]?.[s.id]
    return C ? <C key={`${s.pluginId}:${s.id}`} /> : null
  })}</>
}

/** A titled Settings section for a place, hidden while no enabled plugin contributes to it. */
export function Placed({ title, place, setting }: { title: string; place: string; /** Registry id of the whole section. */ setting?: string }) {
  const n = useDesktopPlugins().settings.filter((s) => s.place === place).length
  if (n === 0) return null
  const sec = <Sec title={title}><PluginSettings place={place} /></Sec>
  return setting ? <Tag setting={setting}>{sec}</Tag> : sec
}
