import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'
import { on } from './bus'
import { CODING_SERVER_IDS, desktopPlugins, enabledDesktopIds, type PluginSnapshot } from './pluginHost'

export function useDesktopPlugins(): PluginSnapshot {
  return useSyncExternalStore(desktopPlugins.subscribe, desktopPlugins.snapshot, desktopPlugins.snapshot)
}

/** Follow `disabledPlugins`. A toggle in this window updates at once; a poll catches one made elsewhere. */
export function usePluginSync() {
  useEffect(() => {
    let dead = false
    let gen = 0
    const apply = (off: string[]) => {
      const before = desktopPlugins.snapshot().enabled.join('\n')
      desktopPlugins.sync(enabledDesktopIds(desktopPlugins.ids(), off))
      if (desktopPlugins.snapshot().enabled.join('\n') !== before) void window.desktop?.pluginsRefresh?.()
    }
    const pull = () => {
      const n = ++gen
      api.settings().then((s) => { if (!dead && n === gen) apply(s.disabledPlugins ?? []) }).catch(() => {})
    }
    pull()
    // ponytail: 2s poll. An SSE settings event would replace it.
    const t = setInterval(pull, 2000)
    const off = on('plugins:changed', (d) => {
      const e = d as { id?: string; enabled?: boolean }
      if (!e?.id) return
      const family = CODING_SERVER_IDS.some((id) => id === e.id)
      const known = desktopPlugins.ids().includes(e.id)
      if (!known && !family) return
      if (e.id === 'coding' && !e.enabled) desktopPlugins.setEnabled('coding', false)
      else if (known && e.id !== 'coding') desktopPlugins.setEnabled(e.id, !!e.enabled)
      void window.desktop?.pluginsRefresh?.()
      pull()
    })
    return () => { dead = true; clearInterval(t); off() }
  }, [])
}
