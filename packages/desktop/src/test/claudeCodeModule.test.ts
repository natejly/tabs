import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newApi from '../renderer/src/plugins/claude-code/api'
import * as newPerm from '../renderer/src/plugins/claude-code/permissions'
import * as newStore from '../renderer/src/plugins/claude-code/store'
import * as newModel from '../renderer/src/plugins/claude-code/cardModel'
import * as newText from '../renderer/src/plugins/claude-code/text'
import * as newDock from '../renderer/src/plugins/claude-code/dock'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const PC = 'plugins/claude-code'

test('moved modules exist in plugins/claude-code and the old shim paths are gone', () => {
  const moved: [string, string][] = [
    ['lib/code/permissions.ts', 'permissions.ts'], ['lib/code/store.ts', 'store.ts'],
    ['lib/code/text.ts', 'text.ts'], ['lib/code/dock.ts', 'dock.ts'], ['components/code/RepoPicker.tsx', 'RepoPicker.tsx'],
  ]
  for (const [old, nu] of moved) {
    assert.ok(fs.existsSync(path.join(R, PC, nu)), `${nu} exists`)
    assert.ok(!fs.existsSync(path.join(R, old)), `${old} is gone`)
  }
  assert.ok(fs.existsSync(path.join(R, PC, 'api.ts')))
  assert.ok(!fs.existsSync(path.join(R, 'lib/code/api.ts')))
  assert.equal(typeof newApi.codeApi, 'object')
})

test('new modules export values', () => {
  for (const n of [newPerm, newStore, newModel, newText, newDock] as Record<string, unknown>[]) assert.ok(Object.keys(n).length > 0)
})

test('CodeAppView and ReposSettings still live in plugins/claude-code', () => {
  assert.match(read(`${PC}/CodeAppView.tsx`), /export function CodeAppView\(/)
  assert.match(read(`${PC}/ReposSettings.tsx`), /export function ReposSettings\(/)
})

test('the task card, its Diff and Log viewers, and the Inbox row dresser live in plugins/claude-code', () => {
  for (const f of ['cardModel.ts', 'widgets.tsx', 'CodeDiff.tsx', 'CodeLog.tsx', 'diffModel.ts', 'inboxRow.ts']) assert.ok(fs.existsSync(path.join(R, PC, f)), f)
  assert.ok(!fs.existsSync(path.join(R, PC, 'events.ts')), 'the transcript-bubble converter went with the session page')
})
