import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { on } from './bus'
import { CODING_SERVER_IDS, desktopPlugins, enabledDesktopIds, type PluginSnapshot } from './pluginHost'

export function useDesktopPlugins(): PluginSnapshot {
  return useSyncExternalStore(desktopPlugins.subscribe, desktopPlugins.snapshot, desktopPlugins.snapshot)
}

/** Follow `disabledPlugins`. A toggle in this window updates at once; the app's `settings` event (live) catches one made elsewhere. */
export function usePluginSync() {
  const off = useApp().settings.disabledPlugins
  const loaded = off !== DEFAULT_SETTINGS.disabledPlugins // identity: not yet replaced by the server's copy
  const key = off.join('\n')
  useEffect(() => {
    if (!loaded) return
    const before = desktopPlugins.snapshot().enabled.join('\n')
    desktopPlugins.sync(enabledDesktopIds(desktopPlugins.ids(), off))
    if (desktopPlugins.snapshot().enabled.join('\n') !== before) void window.desktop?.pluginsRefresh?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, key])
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
    const offBus = on('plugins:changed', (d) => {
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
    return () => { dead = true; offBus() }
  }, [])
}
