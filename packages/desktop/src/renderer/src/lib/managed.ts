import { useEffect, useState } from 'react'
import { api } from '../api'

/** What the organization's MDM profile fixes (macOS managed preferences, read by the server): setting keys only. */
export interface Managed { managed: boolean; keys: string[]; organization?: string }
const NONE: Managed = { managed: false, keys: [] }
let cached: Promise<Managed> | undefined
export const loadManaged = (): Promise<Managed> => (cached ??= api.managedSettings().catch(() => NONE))
/** The managed keys, once loaded (none until then, and when the server cannot be asked). */
export function useManaged(): Managed {
  const [m, setM] = useState<Managed>(NONE)
  useEffect(() => { let live = true; void loadManaged().then((v) => { if (live) setM(v) }); return () => { live = false } }, [])
  return m
}
/** Whether a setting key is managed. */
export const isManaged = (m: Managed, key: string | undefined): boolean => !!key && m.keys.includes(key)
export const MANAGED_NOTICE = 'Some settings are managed by your organization and cannot be changed here.'
