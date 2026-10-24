import type { FC, ReactNode } from 'react'
import { panelsIn } from '../lib/pluginHost'
import { useDesktopPlugins, usePluginSync } from '../lib/useDesktopPlugins'
import { VoiceAdvanced, VoiceSection } from '../pages/SettingsVoice'
import { CodeDockHost } from './code/CodeDockHost'
import { CodingViewSetting } from './code/CodingViewSetting'
import { MeetingHost } from './meetings/MeetingHost'
import { TalkProvider } from './TalkProvider'
import { NotchHost, NotchSettings } from './Notch'
import { VoiceHost } from './VoiceHost'
import { VoicePanel } from './VoicePanel'

const PANEL: Record<string, Record<string, FC<{ agentId?: string }>>> = {
  voice: {
    host: VoiceHost,
    widget: ({ agentId }) => (agentId ? <VoicePanel agentId={agentId} /> : null),
  },
  meetings: { host: MeetingHost },
  notch: { host: NotchHost },
  coding: { host: CodeDockHost },
}
const SETTING: Record<string, Record<string, FC>> = {
  voice: { voice: VoiceSection, engines: VoiceAdvanced },
  notch: { notch: NotchSettings },
  coding: { view: CodingViewSetting },
}

/** Wraps the shell so voice can mount and unmount without remounting the chat. */
export function VoiceGate({ children }: { children: ReactNode }) {
  usePluginSync()
  const on = useDesktopPlugins().enabled.includes('voice')
  return <TalkProvider live={on}>{children}</TalkProvider>
}

/** Every enabled panel in the slot. A notch pill is another slot; it does not replace the voice widget. */
export function PluginPanels({ slot, agentId }: { slot: string; agentId?: string }) {
  const panels = panelsIn(useDesktopPlugins(), slot)
  return <>{panels.map((s) => {
    const C = PANEL[s.pluginId]?.[s.id]
    return C ? <C key={`${s.pluginId}:${s.id}`} agentId={agentId} /> : null
  })}</>
}

export function PluginSettings({ place }: { place: string }) {
  const rows = useDesktopPlugins().settings.filter((s) => s.place === place)
  return <>{rows.map((s) => {
    const C = SETTING[s.pluginId]?.[s.id]
    return C ? <C key={`${s.pluginId}:${s.id}`} /> : null
  })}</>
}
