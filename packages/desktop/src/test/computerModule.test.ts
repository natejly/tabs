import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldBoxes from '../renderer/src/lib/boxes'
import * as newBoxes from '../renderer/src/plugins/computer/boxes'
import * as oldScreen from '../renderer/src/lib/screen'
import * as newScreen from '../renderer/src/plugins/computer/screen'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

// Phase 4C: the computer feature's desktop code lives in plugins/computer/, old paths are re-export shims.
const same = (a: object, b: object) => {
  const names = Object.keys(b)
  assert.ok(names.length > 3)
  for (const k of names) assert.equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], k)
}
test('boxes and screen exports are identical at old and new paths', () => { same(oldBoxes, newBoxes); same(oldScreen, newScreen) })

test('old paths are one-line shims to plugins/computer', () => {
  for (const [old, n] of [['components/ScreenCard.tsx', 'ScreenCard'], ['lib/boxes.ts', 'boxes'], ['lib/screen.ts', 'screen'], ['widgets/computer/index.tsx', 'widgets'], ['pages/SettingsComputer.tsx', 'SettingsComputer']] as const) {
    assert.ok(fs.existsSync(path.join(R, 'plugins/computer', `${n}.ts${n === 'boxes' || n === 'screen' ? '' : 'x'}`)), n)
    const s = read(old)
    assert.match(s, new RegExp(`from '(\\.\\./)+plugins/computer/${n}'`), old)
    assert.ok(s.length < 250, `${old} is only a shim`)
  }
})

test('ScreenCard imports the plugin-local screen module', () => {
  assert.match(read('plugins/computer/ScreenCard.tsx'), /from '\.\/screen'/)
})
