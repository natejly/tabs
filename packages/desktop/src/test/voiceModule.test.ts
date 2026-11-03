import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newApi from '../renderer/src/plugins/voice/voiceApi'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

// Phase 5C: the voice feature's desktop code lives in plugins/voice/; the old shims are deleted (Phase 6).
test('voiceApi exports values; old paths are gone', () => {
  assert.ok(Object.keys(newApi).length > 1)
  for (const [old, n, ext] of [['components/VoicePanel.tsx', 'VoicePanel', 'tsx'], ['components/VoiceHost.tsx', 'VoiceHost', 'tsx'], ['lib/voiceApi.ts', 'voiceApi', 'ts']] as const) {
    assert.ok(fs.existsSync(path.join(R, 'plugins/voice', `${n}.${ext}`)), n)
    assert.ok(!fs.existsSync(path.join(R, old)), old)
  }
})

test('surfaces and settings import the plugin-local modules', () => {
  const s = read('plugins/voice/surfaces.tsx')
  assert.match(s, /from '\.\/VoicePanel'/)
  assert.match(s, /from '\.\/VoiceHost'/)
  assert.match(read('plugins/voice/SettingsVoice.tsx'), /from '\.\/voiceApi'/)
})
