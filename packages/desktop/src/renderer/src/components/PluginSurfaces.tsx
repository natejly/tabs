import type { Entry } from '@boathouse/protocol'
import type { FC, ReactNode } from 'react'
import { panelsIn } from '../lib/pluginHost'
import { useDesktopPlugins, usePluginSync } from '../lib/useDesktopPlugins'
import { TalkProvider } from './TalkProvider'

type PanelProps = { agentId?: string; /** The chat's entries for the current session (chat slot only). */ entries?: Entry[] }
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
export function PluginPanels({ slot, agentId, entries }: { slot: string; agentId?: string; entries?: Entry[] }) {
  const panels = panelsIn(useDesktopPlugins(), slot)
  return <>{panels.map((s) => {
    const C = PANEL[s.pluginId]?.[s.id]
    return C ? <C key={`${s.pluginId}:${s.id}`} agentId={agentId} entries={entries} /> : null
  })}</>
}

export function PluginSettings({ place }: { place: string }) {
  const rows = useDesktopPlugins().settings.filter((s) => s.place === place)
  return <>{rows.map((s) => {
    const C = SETTING[s.pluginId]?.[s.id]
    return C ? <C key={`${s.pluginId}:${s.id}`} /> : null
  })}</>
}
