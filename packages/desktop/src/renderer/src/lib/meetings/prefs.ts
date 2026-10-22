// Per-device meeting prefs in localStorage; every access is guarded (private windows, blocked storage).
export const PREF_KEYS = ['meetings.defaultAgent', 'meetings.micDevice', 'meetings.systemDevice', 'meetings.suggest', 'meetings.consentSeen'] as const
export type PrefKey = (typeof PREF_KEYS)[number]

export function makePrefs(store: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage) {
  return {
    get(k: PrefKey): string | null { try { return store().getItem(k) } catch { return null } },
    set(k: PrefKey, v: string): void { try { store().setItem(k, v) } catch { /* unavailable */ } },
    /** `meetings.suggest` defaults on. */
    suggest(): boolean { return this.get('meetings.suggest') !== '0' },
    setSuggest(on: boolean): void { this.set('meetings.suggest', on ? '1' : '0') },
    consentSeen(): boolean { return this.get('meetings.consentSeen') === '1' },
  }
}
export const prefs = makePrefs()
export const meetingsOn = (s: { disabledPlugins: string[] }) => !s.disabledPlugins.includes('meetings')
