import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { collectAppViews } from '../renderer/src/components/apps/viewsLib'
import { RETIRED_SLOTS } from '../renderer/src/lib/pluginHost'
import { pluginDesktops } from '../renderer/src/plugins/registry'
import { renderers as coreNew } from '../renderer/src/plugins/core/widgets'
import { renderers as imNew } from '../renderer/src/plugins/imessage/widgets'
import * as imMsgNew from '../renderer/src/plugins/imessage/messages'
import * as devNew from '../renderer/src/plugins/devices/devices'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const ids = (file: RegExp): string[] => fs.readdirSync(path.join(R, 'plugins'), { withFileTypes: true }).filter((d) => d.isDirectory() && fs.readdirSync(path.join(R, 'plugins', d.name)).some((f) => file.test(f))).map((d) => d.name).sort()

const OLD_WIDGETS = ['ambition', 'claude-code', 'computer', 'core', 'google', 'imessage', 'meetings']
const OLD_APPS = ['vault', 'imessage', 'google', 'claude-code', 'codex-cli', 'meetings', 'backup', 'librarybackup', 'cloudsync', 'briefings', 'boathouse-browser', 'missions']

test('every widget folder of the old registry has a plugins/<id>/widgets module', () => {
  const have = ids(/^widgets\.tsx?$/)
  for (const id of OLD_WIDGETS) assert.ok(have.includes(id), id)
})

test('old widget/lib shim files are gone and the plugin modules export values', () => {
  for (const f of ['widgets/core/index.tsx', 'widgets/botintro/index.tsx', 'widgets/imessage/index.ts', 'widgets/imessage/messages.tsx', 'lib/devices.ts']) assert.ok(!fs.existsSync(path.join(R, f)), f)
  for (const r of [coreNew, imNew]) assert.ok(Object.keys(r).length > 0)
  for (const m of [devNew, imMsgNew]) assert.ok(Object.keys(m).length > 0)
})

test('app views: app.tsx present for exactly the old keys, notReady flags match, path helper keys by folder', () => {
  assert.deepEqual(ids(/^app\.tsx$/), [...OLD_APPS].sort())
  const fake = Object.fromEntries(ids(/^app\.tsx$/).map((id) => [`../../plugins/${id}/app.tsx`, { appView: (() => null) as never, showWhenNotReady: /showWhenNotReady = true/.test(read(`plugins/${id}/app.tsx`)) || undefined }]))
  const { views, whenNotReady } = collectAppViews(fake)
  assert.deepEqual(Object.keys(views).sort(), [...OLD_APPS].sort())
  assert.deepEqual([...whenNotReady].sort(), ['backup', 'cloudsync', 'codex-cli', 'google', 'librarybackup', 'missions'])
})

test('desktop descriptors keep their registration order', () => {
  assert.deepEqual(pluginDesktops.map((d) => d.id), ['voice', 'meetings', 'missions', 'dictation', 'chromeimport', 'commands', 'botcomputer', 'watches', 'devicepanel', 'pulls', 'showtab', 'issues', 'claude-plan', 'coding', 'claude-code', 'codex-cli', 'acp-engine', 'cursor-cli', 'cursor-engine', 'grok-cli', 'agents', 'avatar', 'cloudsync', 'library', 'steerplan', 'waiting', 'workers']) // alphabetical folder order, then desktopOrder
})

test('surfaces exist for exactly the old panel/settings owners', () => {
  assert.deepEqual(ids(/^surfaces\.tsx$/), ['acp-engine', 'agents', 'avatar', 'botcomputer', 'chromeimport', 'claude-code', 'claude-plan', 'cloudsync', 'codex-cli', 'coding', 'commands', 'cursor-cli', 'cursor-engine', 'devicepanel', 'dictation', 'grok-cli', 'issues', 'library', 'meetings', 'pulls', 'showtab', 'steerplan', 'voice', 'waiting', 'watches', 'workers', 'workflows'])
  const s = (id: string) => read(`plugins/${id}/surfaces.tsx`)
  assert.match(s('meetings'), /panels.*host: MeetingHost/)
  assert.ok(!fs.existsSync(path.join(R, 'plugins/notch')), 'the notch plugin is gone')
  assert.match(s('coding'), /panels.*host: CodeDockHost/)
  assert.match(s('chromeimport'), /browser: BrowserSettings/)
  assert.match(s('claude-plan'), /plan: ClaudePlan/)
})

test('every panel a plugin registers is in a slot the app draws', () => {
  const src = (fs.readdirSync(R, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx')).map((f) => read(f)).join('\n')
  const drawn = new Set([...src.matchAll(/<PluginPanels slot="([a-z-]+)"/g)].map((m) => m[1]!))
  assert.deepEqual(pluginDesktops.flatMap((d) => (d.screens ?? []).filter((s) => s.kind === 'panel' && !drawn.has(s.slot)).map((s) => `${d.id}: ${s.slot}`)), [])
  for (const slot of Object.keys(RETIRED_SLOTS)) assert.ok(!drawn.has(slot), `${slot} is retired, yet drawn`)
})

test('glob patterns match the filenames in use', () => {
  assert.match(read('widgets/registry.ts'), /import\.meta\.glob<Mod>\('\.\.\/plugins\/\*\/widgets\.\{ts,tsx\}'\)/)
  assert.match(read('components/apps/views.ts'), /import\.meta\.glob<AppMod>\('\.\.\/\.\.\/plugins\/\*\/app\.tsx', \{ eager: true \}\)/)
  assert.match(read('components/PluginSurfaces.tsx'), /import\.meta\.glob<Surf>\('\.\.\/plugins\/\*\/surfaces\.tsx', \{ eager: true \}\)/)
  assert.match(read('plugins/registry.ts'), /import\.meta\.glob<[^>]*>\('\.\/\*\/index\.ts', \{ eager: true \}\)/)
})
