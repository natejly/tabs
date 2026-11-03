import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldApi from '../renderer/src/lib/voiceApi'
import * as newApi from '../renderer/src/plugins/voice/voiceApi'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

// Phase 5C: the voice feature's desktop code lives in plugins/voice/, old paths are re-export shims.
test('voiceApi exports are identical at old and new paths', () => {
  const names = Object.keys(newApi)
  assert.ok(names.length > 1)
  for (const k of names) assert.equal((oldApi as Record<string, unknown>)[k], (newApi as Record<string, unknown>)[k], k)
})

test('old paths are one-line shims to plugins/voice', () => {
  for (const [old, n, ext] of [['components/VoicePanel.tsx', 'VoicePanel', 'tsx'], ['components/VoiceHost.tsx', 'VoiceHost', 'tsx'], ['lib/voiceApi.ts', 'voiceApi', 'ts']] as const) {
    assert.ok(fs.existsSync(path.join(R, 'plugins/voice', `${n}.${ext}`)), n)
    const s = read(old)
    assert.match(s, new RegExp(`from '(\\.\\./)+plugins/voice/${n}'`), old)
    assert.ok(s.length < 250, `${old} is only a shim`)
  }
})

test('surfaces and settings import the plugin-local modules', () => {
  const s = read('plugins/voice/surfaces.tsx')
  assert.match(s, /from '\.\/VoicePanel'/)
  assert.match(s, /from '\.\/VoiceHost'/)
  assert.match(read('plugins/voice/SettingsVoice.tsx'), /from '\.\/voiceApi'/)
})
