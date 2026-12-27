import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SETTINGS_PAGES } from '../renderer/src/lib/nav'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
/** plugin id -> the pages its `settingsPages` blocks join. */
const pluginBlocks = (): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  for (const d of fs.readdirSync(path.join(R, 'plugins'), { withFileTypes: true })) {
    const f = path.join('plugins', d.name, 'settings.tsx')
    if (!d.isDirectory() || !fs.existsSync(path.join(R, f))) continue
    out[d.name] = [...read(f).matchAll(/page: '([\w/]+)'/g)].map((m) => m[1]!)
  }
  return out
}

test('core owns every Settings page label; plugins only join pages that exist', () => {
  const core = read('pages/Settings.tsx').match(/const ICONS[^{]*\{([\s\S]*?)\n\}/)![1]! // ids and icons; the labels come from the protocol's SETTINGS_PAGE_LABELS
  const coreIds = [...core.matchAll(/'?([a-z]+(?:\/[a-z]+)?)'?: '/g)].map((m) => m[1]!)
  assert.deepEqual(coreIds, [...SETTINGS_PAGES])
  const plug = pluginBlocks()
  for (const [plugin, pages] of Object.entries(plug)) for (const p of pages) assert.ok((SETTINGS_PAGES as readonly string[]).includes(p), `${plugin} -> ${p}`)
  assert.deepEqual({ memory: plug.memory, computer: plug.computer, devices: plug.devices, routines: plug.routines }, {
    memory: ['data', 'advanced/tuning'], computer: ['advanced', 'data'], devices: ['backends', 'backends', 'backends', 'advanced/server'], routines: ['general', 'general', 'general'],
  })
})

test('old shim paths are gone and Settings has no hardcoded plugin pages', () => {
  for (const f of ['pages/SettingsMemory', 'pages/SettingsComputer', 'pages/SettingsDevices', 'components/meetings/MeetingsSettings', 'components/code/ReposSettings', 'components/ChromeLogins', 'plugins/SchemaFields', 'pages/Routines', 'components/RoutineCard', 'lib/routineSplit', 'plugins/voice/VoicePage']) {
    assert.ok(!fs.existsSync(path.join(R, `${f}.tsx`)) && !fs.existsSync(path.join(R, `${f}.ts`)), f)
  }
  const s = read('pages/Settings.tsx')
  for (const n of ['ComputerSettings', 'DevicesPage', 'PhoneAccess', 'Routines', 'ProactiveSec']) assert.equal(s.includes(n), false, n)
  assert.doesNotMatch(s, /from '\.\.\/plugins\//) // a plugin's section reaches a page through its settings.tsx only
  assert.match(read('pages/blocks.tsx'), /import\.meta\.glob[^)]*plugins\/\*\/settings\.tsx/)
})

test('rows a plugin adds to a named group are drawn: the page has a section that asks for that group', () => {
  const pages = fs.readdirSync(path.join(R, 'pages')).filter((f) => f.endsWith('.tsx')).map((f) => read(`pages/${f}`)).join('\n')
  const drawn = new Set([...pages.matchAll(/<GroupRows page="([\w/]+)" group="([\w-]+)"/g)].map((m) => `${m[1]}#${m[2]}`))
  const asked = fs.readdirSync(path.join(R, 'plugins')).map((d) => path.join('plugins', d, 'settings.tsx')).filter((f) => fs.existsSync(path.join(R, f)))
    .flatMap((f) => [...read(f).matchAll(/page: '([\w/]+)', group: '([\w-]+)'/g)].map((m) => `${m[1]}#${m[2]}`))
  assert.ok(asked.length > 3)
  assert.deepEqual(asked.filter((g) => !drawn.has(g)), [])
})

test('the Safety page names no coding feature; the coding plugin adds its row to "What Bots can do"', () => {
  assert.doesNotMatch(read('pages/SettingsSafety.tsx'), /Coding sessions|coding\/sessions|coding\.permission/)
  assert.match(read('plugins/claude-code/settings.tsx'), /page: 'safety', group: 'bots'[^\n]*row="coding\.permission-act"/)
})

test('Projects links to the settings one project can override', () => {
  assert.match(read('plugins/claude-code/settings.tsx'), /page: 'coding\/git'[^\n]*\n[^\n]*setting="coding\.projects">\s*<ReposSettings \/>\s*<SessionsLink [^\n]*row="coding\.scope"/)
})
