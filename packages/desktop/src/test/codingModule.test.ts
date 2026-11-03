import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newApi from '../renderer/src/plugins/coding/api'
import * as newRows from '../renderer/src/plugins/coding/rows'
import * as newView from '../renderer/src/plugins/coding/view'
import * as newCommand from '../renderer/src/plugins/coding/command'
import * as newTermbuf from '../renderer/src/plugins/coding/termbuf'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const PC = 'plugins/coding'

test('moved modules exist in plugins/coding and the old shim paths are gone', () => {
  const moved: [string, string][] = [
    ['lib/code/rows.ts', 'rows.ts'], ['lib/code/view.ts', 'view.ts'], ['lib/code/command.ts', 'command.ts'], ['lib/code/termbuf.ts', 'termbuf.ts'],
    ['components/code/ActivityStream.tsx', 'ActivityStream.tsx'], ['components/code/BotCoding.tsx', 'BotCoding.tsx'],
    ['components/code/CodeDockHost.tsx', 'CodeDockHost.tsx'], ['components/code/CodeSessionPage.tsx', 'CodeSessionPage.tsx'],
    ['components/code/CodingTerminals.tsx', 'CodingTerminals.tsx'], ['components/code/TermView.tsx', 'TermView.tsx'], ['components/code/hooks.ts', 'hooks.ts'],
  ]
  for (const [old, nu] of moved) {
    assert.ok(fs.existsSync(path.join(R, PC, nu)), `${nu} exists`)
    assert.ok(!fs.existsSync(path.join(R, old)), `${old} is gone`)
  }
  assert.match(read(`${PC}/surfaces.tsx`), /from '\.\/CodeDockHost'/)
})

test('lib/code/api shim is gone; terminalsApi lives in plugins/coding/api', () => {
  assert.ok(!fs.existsSync(path.join(R, 'lib/code/api.ts')))
  assert.equal(typeof newApi.terminalsApi, 'object')
  assert.equal(typeof newApi.terminalLabel, 'function')
})

test('new modules export values', () => {
  for (const n of [newRows, newView, newCommand, newTermbuf] as Record<string, unknown>[]) assert.ok(Object.keys(n).length > 0)
})
