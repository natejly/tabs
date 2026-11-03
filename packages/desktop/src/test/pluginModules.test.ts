import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { collectAppViews } from '../renderer/src/components/apps/viewsLib'
import * as host from '../renderer/src/lib/pluginHost'
import { pluginDesktops } from '../renderer/src/plugins/registry'
import { renderers as coreOld } from '../renderer/src/widgets/core'
import { renderers as coreNew } from '../renderer/src/plugins/core/widgets'
import { renderers as botOld } from '../renderer/src/widgets/botintro'
import { renderers as botNew } from '../renderer/src/plugins/botintro/widgets'
import { renderers as imOld } from '../renderer/src/widgets/imessage'
import { renderers as imNew } from '../renderer/src/plugins/imessage/widgets'
import * as imMsgOld from '../renderer/src/widgets/imessage/messages'
import * as imMsgNew from '../renderer/src/plugins/imessage/messages'
import * as devOld from '../renderer/src/lib/devices'
import * as devNew from '../renderer/src/plugins/devices/devices'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const ids = (file: RegExp): string[] => fs.readdirSync(path.join(R, 'plugins'), { withFileTypes: true }).filter((d) => d.isDirectory() && fs.readdirSync(path.join(R, 'plugins', d.name)).some((f) => file.test(f))).map((d) => d.name).sort()

const OLD_WIDGETS = ['ambition', 'botintro', 'claude-code', 'computer', 'core', 'google', 'imessage', 'meetings', 'onboarding']
const OLD_APPS = ['vault', 'imessage', 'google', 'claude-code', 'meetings', 'backup', 'briefings', 'chromectl']

test('every widget folder of the old registry has a plugins/<id>/widgets module', () => {
  const have = ids(/^widgets\.tsx?$/)
  for (const id of OLD_WIDGETS) assert.ok(have.includes(id), id)
})

test('old widget shims re-export the same objects', () => {
  assert.equal(coreOld, coreNew)
  assert.equal(botOld, botNew)
  assert.equal(imOld, imNew)
})

test('lib/devices and widgets/imessage/messages shims re-export the same functions', () => {
  for (const [o, n] of [[devOld, devNew], [imMsgOld, imMsgNew]] as const) {
    assert.deepEqual(Object.keys(o).sort(), Object.keys(n).sort())
    for (const k of Object.keys(n)) assert.equal((o as Record<string, unknown>)[k], (n as Record<string, unknown>)[k], k)
    assert.ok(Object.keys(n).length > 0)
  }
})

test('app views: app.tsx present for exactly the old keys, notReady flags match, path helper keys by folder', () => {
  assert.deepEqual(ids(/^app\.tsx$/), [...OLD_APPS].sort())
  const fake = Object.fromEntries(ids(/^app\.tsx$/).map((id) => [`../../plugins/${id}/app.tsx`, { appView: (() => null) as never, showWhenNotReady: /showWhenNotReady = true/.test(read(`plugins/${id}/app.tsx`)) || undefined }]))
  const { views, whenNotReady } = collectAppViews(fake)
  assert.deepEqual(Object.keys(views).sort(), [...OLD_APPS].sort())
  assert.deepEqual([...whenNotReady].sort(), ['backup', 'google'])
})

test('desktop descriptors keep their registration order and identity', () => {
  assert.deepEqual(pluginDesktops.map((d) => d.id), ['voice', 'meetings', 'notch', 'chromeimport', 'coding'])
  for (const d of pluginDesktops) assert.equal((host as unknown as Record<string, unknown>)[`${d.id}Desktop`], d)
})

test('surfaces exist for exactly the old panel/settings owners', () => {
  assert.deepEqual(ids(/^surfaces\.tsx$/), ['chromeimport', 'coding', 'meetings', 'notch', 'voice'])
  const s = (id: string) => read(`plugins/${id}/surfaces.tsx`)
  assert.match(s('voice'), /host:[\s\S]*widget:[\s\S]*voice: VoiceSection, engines: VoiceAdvanced/)
  assert.match(s('meetings'), /panels.*host: MeetingHost/)
  assert.match(s('notch'), /panels.*host: NotchHost[\s\S]*notch: NotchSettings/)
  assert.match(s('coding'), /panels.*host: CodeDockHost/)
  assert.match(s('chromeimport'), /logins: ChromeLogins/)
})

test('glob patterns match the filenames in use', () => {
  assert.match(read('widgets/registry.ts'), /import\.meta\.glob<Mod>\('\.\.\/plugins\/\*\/widgets\.\{ts,tsx\}'\)/)
  assert.match(read('components/apps/views.ts'), /import\.meta\.glob<AppMod>\('\.\.\/\.\.\/plugins\/\*\/app\.tsx', \{ eager: true \}\)/)
  assert.match(read('components/PluginSurfaces.tsx'), /import\.meta\.glob<Surf>\('\.\.\/plugins\/\*\/surfaces\.tsx', \{ eager: true \}\)/)
  assert.match(read('plugins/registry.ts'), /import\.meta\.glob<[^>]*>\('\.\/\*\/index\.ts', \{ eager: true \}\)/)
})
