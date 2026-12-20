import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'

/** The app's bundle id: the name MDM gives the managed-preferences file (/Library/Managed Preferences/<id>.plist). */
export const MANAGED_BUNDLE_ID = 'com.natejly.boathouse'
/** Reserved key: the organization's name for the notice. Never a setting. */
export const MANAGED_ORG_KEY = 'ManagedByOrganization'

export interface ManagedPrefs { values: Record<string, unknown>; organization?: string; source?: string }

/** Where MDM writes them: the user's own file, then the machine-wide one. `BOATHOUSE_MANAGED_PLIST` points at one file instead (tests; an empty value turns the lookup off). */
export function managedPaths(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, user: string = os.userInfo().username): string[] {
  if (env.BOATHOUSE_MANAGED_PLIST !== undefined) return env.BOATHOUSE_MANAGED_PLIST ? [env.BOATHOUSE_MANAGED_PLIST] : []
  if (platform !== 'darwin') return []
  return [`/Library/Managed Preferences/${user}/${MANAGED_BUNDLE_ID}.plist`, `/Library/Managed Preferences/${MANAGED_BUNDLE_ID}.plist`]
}

/** A plist as JSON: `plutil` reads XML and binary plists; a file that is already a JSON object (a test fixture) needs no tool. Anything unreadable is nothing. */
export function readPlist(file: string): Record<string, unknown> | undefined {
  try {
    const raw = fs.readFileSync(file)
    const text = raw.toString('utf8').trimStart()
    const json = text.startsWith('{') ? text : execFileSync('plutil', ['-convert', 'json', '-o', '-', '--', file], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })
    const v: unknown = JSON.parse(json)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch { return undefined }
}

/** The managed keys, per-user file over the machine-wide one. `accept` keeps only keys that are real settings with valid values; the rest are ignored. */
export function readManaged(accept: (key: string, value: unknown) => boolean, paths: string[] = managedPaths()): ManagedPrefs {
  const out: ManagedPrefs = { values: {} }
  for (const file of [...paths].reverse()) { // later (more specific) files win
    const p = readPlist(file)
    if (!p) continue
    out.source = file
    if (typeof p[MANAGED_ORG_KEY] === 'string') out.organization = p[MANAGED_ORG_KEY].slice(0, 120)
    for (const [k, v] of Object.entries(p)) if (k !== MANAGED_ORG_KEY && accept(k, v)) out.values[k] = v
  }
  return out
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** The first managed key a patch tries to change, else undefined. A key echoed back at its managed value (a whole-object PUT) is not a change; inside a managed object only the patched members count. */
export function managedConflict(patch: Record<string, unknown>, managed: Record<string, unknown>): string | undefined {
  for (const [k, mv] of Object.entries(managed)) {
    if (!(k in patch) || patch[k] === undefined) continue
    const pv = patch[k]
    if (isObj(mv) && isObj(pv)) { const bad = Object.keys(pv).find((m) => m in mv && !same(pv[m], mv[m])); if (bad) return `${k}.${bad}`; continue }
    if (!same(pv, mv)) return k
  }
  return undefined
}
