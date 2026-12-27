import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { searchSettings, settingsEntry, type CapabilitySlot } from '@boathouse/protocol'
import { serviceSlots } from '../renderer/src/pages/SettingsPlugins'

const read = (p: string) => fs.readFileSync(new URL(`../renderer/src/${p}`, import.meta.url), 'utf8')

test('Services leaves out jobs picked elsewhere and jobs no choice here can do', () => {
  const slot = (id: string, available: boolean) => ({ id, label: id, side: 'server', global: 'a', providers: [{ id: 'a', label: 'A', available, state: 'available' }] }) as unknown as CapabilitySlot
  assert.deepEqual(serviceSlots([slot('transcriber', true), slot('sandbox', true), slot('local-runtime', true), slot('browser', true), slot('credential-store', true), slot('memory', true), slot('browser-logins', false)]).map((s) => s.id), ['memory'])
})

test('a new page follows "Show pages agents open": float-on-hide never overrides it', () => {
  assert.match(read('lib/useAgentPages.ts'), /const mode = w\.mode\n/)
})

test('Mac-only rows: default browser and the Bot computer runtime', () => {
  for (const id of ['general.default-browser', 'computer.runtime']) assert.equal(settingsEntry(id)!.macOnly, true, id)
  assert.match(read('plugins/chromeimport/BrowserSettings.tsx'), /isMac\(\) && <DefaultBrowserRow \/>/)
  assert.match(read('plugins/computer/SettingsComputer.tsx'), /if \(!isMac\(\)\) return null/)
})

test('push to talk off a Mac never starts a call with the mic shut, nor opens it unasked', () => {
  assert.match(read('plugins/voice/TalkHost.tsx'), /talkListen === 'ptt' && !isMac\(\)\) return showToast/)
  assert.match(read('plugins/voice/SettingsVoice.tsx'), /\(mac \|\| settings\.talkListen === 'ptt'\)/)
})

test('renamed rows are still found by their old names', () => {
  for (const [q, id] of [['Auto-show floating preview', 'general.auto-float-preview'], ['Engines', 'apps.engines'], ['Used by', 'apps.used-by']] as const) assert.ok(searchSettings(q).some((h) => JSON.stringify(h).includes(id)), q)
})
