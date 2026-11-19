import { resolveDataRoot } from '@boathouse/protocol/dataroot'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LocalSettings, PermissionLevel } from '@boathouse/protocol'

export function dataRoot(): string {
  return resolveDataRoot()
}

const lvl = (v: unknown): PermissionLevel | undefined => (v === 'ask' || v === 'always' || v === 'never' ? v : undefined)

/** Re-read on every request. Missing/corrupt file => 'ask'. An invalid ceiling fails closed ('never'). */
export function loadSettings(root = dataRoot()): LocalSettings & { localRoot: string } {
  let j: Record<string, unknown> = {}
  try { j = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')) ?? {} } catch { /* defaults */ }
  let h: Record<string, unknown> = {}
  try { h = JSON.parse(readFileSync(join(root, 'local-settings.json'), 'utf8')) ?? {} } catch { /* none */ }
  const ceiling = j.localToolPermissionCeiling === undefined ? undefined : (lvl(j.localToolPermissionCeiling) ?? 'never')
  return {
    localToolPermission: lvl(j.localToolPermission) ?? 'ask',
    ...(ceiling && { localToolPermissionCeiling: ceiling }),
    halted: j.halted === true || h.halted === true, // desktop kill switch; either file
    localRoot: typeof j.localRoot === 'string' && j.localRoot ? j.localRoot : homedir(),
  }
}
