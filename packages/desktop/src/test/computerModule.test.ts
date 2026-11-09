import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newBoxes from '../renderer/src/plugins/computer/boxes'
import * as newScreen from '../renderer/src/plugins/computer/screen'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

// Phase 4C: the computer feature's desktop code lives in plugins/computer/; the old re-export shims are deleted (Phase 6).
const has = (m: object) => assert.ok(Object.keys(m).length > 3)
test('boxes and screen export values', () => { has(newBoxes); has(newScreen) })

test('old paths are gone; new modules exist in plugins/computer', () => {
  for (const [old, n] of [['components/ScreenCard.tsx', 'ScreenCard'], ['lib/boxes.ts', 'boxes'], ['lib/screen.ts', 'screen'], ['widgets/computer/index.tsx', 'widgets'], ['pages/SettingsComputer.tsx', 'SettingsComputer']] as const) {
    assert.ok(fs.existsSync(path.join(R, 'plugins/computer', `${n}.ts${n === 'boxes' || n === 'screen' ? '' : 'x'}`)), n)
    assert.ok(!fs.existsSync(path.join(R, old)), old)
  }
})

test('ScreenCard imports the plugin-local screen module', () => {
  assert.match(read('plugins/computer/ScreenCard.tsx'), /from '\.\/screen'/)
})

test('screenShown: Dev mode, or a handoff click for that Bot', () => {
  const { grantScreen, screenShown } = newScreen
  assert.equal(screenShown(false, 'b1'), false)
  assert.equal(screenShown(true, 'b1'), true)
  grantScreen('b1')
  assert.equal(screenShown(false, 'b1'), true)
  assert.equal(screenShown(false, 'b2'), false)
})
