import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldApi from '../renderer/src/lib/code/api'
import * as newApi from '../renderer/src/plugins/coding/api'
import * as oldRows from '../renderer/src/lib/code/rows'
import * as newRows from '../renderer/src/plugins/coding/rows'
import * as oldView from '../renderer/src/lib/code/view'
import * as newView from '../renderer/src/plugins/coding/view'
import * as oldCommand from '../renderer/src/lib/code/command'
import * as newCommand from '../renderer/src/plugins/coding/command'
import * as oldTermbuf from '../renderer/src/lib/code/termbuf'
import * as newTermbuf from '../renderer/src/plugins/coding/termbuf'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const PC = 'plugins/coding'

test('moved modules exist in plugins/coding and the old paths are shims', () => {
  const moved: [string, string][] = [
    ['lib/code/rows.ts', 'rows.ts'], ['lib/code/view.ts', 'view.ts'], ['lib/code/command.ts', 'command.ts'], ['lib/code/termbuf.ts', 'termbuf.ts'],
    ['components/code/ActivityStream.tsx', 'ActivityStream.tsx'], ['components/code/BotCoding.tsx', 'BotCoding.tsx'],
    ['components/code/CodeDockHost.tsx', 'CodeDockHost.tsx'], ['components/code/CodeSessionPage.tsx', 'CodeSessionPage.tsx'],
    ['components/code/CodingTerminals.tsx', 'CodingTerminals.tsx'], ['components/code/TermView.tsx', 'TermView.tsx'], ['components/code/hooks.ts', 'hooks.ts'],
  ]
  for (const [old, nu] of moved) {
    assert.ok(fs.existsSync(path.join(R, PC, nu)), `${nu} exists`)
    assert.match(read(old), /^export \* from '/, `${old} is a shim`)
  }
  assert.match(read(`${PC}/surfaces.tsx`), /from '\.\/CodeDockHost'/)
})

test('lib/code/api re-exports terminalsApi from plugins/coding/api and no longer defines it', () => {
  assert.match(read('lib/code/api.ts'), /export \{ terminalsApi[^}]*\} from '\.\.\/\.\.\/plugins\/coding\/api'/)
  assert.ok(!/export (const|interface) (terminalsApi|terminalLabel|CodingTerminal)/.test(read('lib/code/api.ts')))
  assert.equal(oldApi.terminalsApi, newApi.terminalsApi)
  assert.equal(oldApi.terminalLabel, newApi.terminalLabel)
})

test('old and new pure modules export the same values', () => {
  for (const [o, n] of [[oldRows, newRows], [oldView, newView], [oldCommand, newCommand], [oldTermbuf, newTermbuf]] as [Record<string, unknown>, Record<string, unknown>][]) {
    const keys = Object.keys(n)
    assert.ok(keys.length > 0)
    for (const k of keys) assert.equal(o[k], n[k], k)
  }
})
