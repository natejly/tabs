import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldApi from '../renderer/src/lib/code/api'
import * as newApi from '../renderer/src/plugins/claude-code/api'
import * as oldPerm from '../renderer/src/lib/code/permissions'
import * as newPerm from '../renderer/src/plugins/claude-code/permissions'
import * as oldStore from '../renderer/src/lib/code/store'
import * as newStore from '../renderer/src/plugins/claude-code/store'
import * as oldEvents from '../renderer/src/lib/code/events'
import * as newEvents from '../renderer/src/plugins/claude-code/events'
import * as oldText from '../renderer/src/lib/code/text'
import * as newText from '../renderer/src/plugins/claude-code/text'
import * as oldDock from '../renderer/src/lib/code/dock'
import * as newDock from '../renderer/src/plugins/claude-code/dock'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const PC = 'plugins/claude-code'

test('moved modules exist in plugins/claude-code and the old paths are shims', () => {
  const moved: [string, string][] = [
    ['lib/code/permissions.ts', 'permissions.ts'], ['lib/code/store.ts', 'store.ts'], ['lib/code/events.ts', 'events.ts'],
    ['lib/code/text.ts', 'text.ts'], ['lib/code/dock.ts', 'dock.ts'], ['components/code/RepoPicker.tsx', 'RepoPicker.tsx'],
  ]
  for (const [old, nu] of moved) {
    assert.ok(fs.existsSync(path.join(R, PC, nu)), `${nu} exists`)
    assert.match(read(old), /^export \* from '/, `${old} is a shim`)
  }
  assert.ok(fs.existsSync(path.join(R, PC, 'api.ts')))
  assert.match(read('lib/code/api.ts'), /export \{ codeApi[^}]*\} from '\.\.\/\.\.\/plugins\/claude-code\/api'/)
  assert.ok(!/export const codeApi/.test(read('lib/code/api.ts')))
})

test('old and new pure modules export the same values', () => {
  assert.equal(oldApi.codeApi, newApi.codeApi)
  for (const [o, n] of [[oldPerm, newPerm], [oldStore, newStore], [oldEvents, newEvents], [oldText, newText], [oldDock, newDock]] as [Record<string, unknown>, Record<string, unknown>][]) {
    const keys = Object.keys(n)
    assert.ok(keys.length > 0)
    for (const k of keys) assert.equal(o[k], n[k], k)
  }
})

test('CodeAppView and ReposSettings still live in plugins/claude-code', () => {
  assert.match(read(`${PC}/CodeAppView.tsx`), /export function CodeAppView\(/)
  assert.match(read(`${PC}/ReposSettings.tsx`), /export function ReposSettings\(/)
})
