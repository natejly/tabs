import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SETTINGS_PAGES } from '../renderer/src/lib/nav'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const pluginPages = (): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  for (const d of fs.readdirSync(path.join(R, 'plugins'), { withFileTypes: true })) {
    const f = path.join('plugins', d.name, 'settings.tsx')
    if (!d.isDirectory() || !fs.existsSync(path.join(R, f))) continue
    const m = /settingsPages[^=]*=\s*\{([\s\S]*)\n\}/.exec(read(f))![1]!
    for (const k of m.matchAll(/^\s{2}(\w+): \{ label:/gm)) (out[k[1]!] ??= []).push(d.name)
  }
  return out
}

test('every Settings page id is a core entry or exactly one plugin entry', () => {
  const core = read('pages/Settings.tsx').match(/CORE_PAGES[^{]*\{([\s\S]*?)\n\}/)![1]!
  const coreIds = [...core.matchAll(/^\s{2}(\w+): \{ label:/gm)].map((m) => m[1]!)
  const plug = pluginPages()
  for (const id of SETTINGS_PAGES) assert.ok(coreIds.includes(id) !== (id in plug), id)
  for (const [id, from] of Object.entries(plug)) assert.equal(from.length, 1, id)
  assert.deepEqual({ memory: plug.memory, computer: plug.computer, devices: plug.devices, routines: plug.routines }, { memory: ['memory'], computer: ['computer'], devices: ['devices'], routines: ['routines'] })
  assert.equal(coreIds.includes('routines'), false)
  assert.ok(SETTINGS_PAGES.includes('routines'))
})

test('old import paths remain as shims and Settings has no hardcoded plugin pages', () => {
  for (const f of ['pages/SettingsMemory', 'pages/SettingsComputer', 'pages/SettingsDevices', 'pages/SettingsVoice', 'components/meetings/MeetingsSettings', 'components/code/ReposSettings', 'components/ChromeLogins', 'plugins/SchemaFields', 'pages/Routines', 'components/RoutineCard', 'lib/routineSplit']) {
    assert.match(read(fs.existsSync(path.join(R, `${f}.tsx`)) ? `${f}.tsx` : `${f}.ts`), /export \{[^}]+\} from '/, f)
  }
  const s = read('pages/Settings.tsx')
  for (const n of ['MemoryPage', 'ComputerSettings', 'DevicesPage', 'PhoneAccess']) assert.equal(s.includes(n), false, n)
  assert.match(s, /import\.meta\.glob[^)]*plugins\/\*\/settings\.tsx/)
})
