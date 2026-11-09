import type { DesktopApi, VoiceSettings } from '@boathouse/protocol'
import { DEFAULT_VOICE_SETTINGS } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { mockVoice } from '../../lib/mock'

/** The desktop voice IPC, or an in-memory stand-in in a plain browser. */
export const vd = (): DesktopApi['voice'] => window.desktop?.voice ?? mockVoice

// Per-device settings shared by the composer toggle, speaker hook and Settings.
let cur: VoiceSettings | null = null
let loading = false
const subs = new Set<() => void>()
const set = (s: VoiceSettings) => { cur = s; subs.forEach((f) => f()) }

/** Current voice settings (null until loaded) and a patch function that resolves the main process' verdict. */
export function useVoiceSettings(): [VoiceSettings | null, (p: Partial<VoiceSettings>) => Promise<{ ok: boolean; error?: string }>] {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => cur)
  useEffect(() => {
    if (cur || loading) return
    loading = true
    vd().getSettings().then(set).catch(() => set(DEFAULT_VOICE_SETTINGS)).finally(() => { loading = false })
  }, [])
  return [v, async (p) => {
    const r = await vd().setSettings(p)
    set(r.settings)
    return r
  }]
}
