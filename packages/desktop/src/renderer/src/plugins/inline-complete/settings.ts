// A non-React reader of this plugin's server settings: fetched at the first field mount, then at most every 30 s. No settings means the server defaults.
import { DEFAULT_SETTINGS, type Clock, type EngineSettings } from './engine'

export const SETTINGS_TTL = 30_000
type Fetched = { plugins?: Record<string, Record<string, unknown>> } | undefined

export function resolveSettings(raw: Record<string, unknown> | undefined, surface: 'editor' | 'composer' | 'coding-composer'): EngineSettings {
  const r = raw ?? {}
  const on = (surface === 'editor' ? r.editors : r.composers) !== false
  const speed = r.speed === 'fast' || r.speed === 'frugal' ? r.speed : 'balanced'
  return {
    enabled: on,
    speed,
    maxLines: r.lines === 'one' ? 1 : 2,
    acceptKey: r.acceptKey === 'arrow' ? 'arrow' : 'tab',
    announce: r.announce !== false,
    model: typeof r.model === 'string' ? r.model : '',
  }
}

export function createSettingsReader(fetchSettings: () => Promise<Fetched>, clock: Clock, id = 'inline-complete') {
  let raw: Record<string, unknown> | undefined
  let at = -Infinity
  let busy: Promise<void> | null = null
  const refresh = (): Promise<void> => {
    if (busy) return busy
    busy = fetchSettings().then((s) => { raw = s?.plugins?.[id]; at = clock.now() }, () => { at = clock.now() }).finally(() => { busy = null })
    return busy
  }
  return {
    /** Current values; starts a refresh when the memo is older than 30 s. Until the first answer: the defaults. */
    get(surface: 'editor' | 'composer' | 'coding-composer'): EngineSettings {
      if (clock.now() - at >= SETTINGS_TTL) void refresh()
      return raw ? resolveSettings(raw, surface) : { ...DEFAULT_SETTINGS, ...resolveSettings(undefined, surface) }
    },
    refresh,
  }
}
