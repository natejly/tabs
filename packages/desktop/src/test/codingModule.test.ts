import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newApi from '../renderer/src/plugins/coding/api'
import * as newTermbuf from '../renderer/src/plugins/coding/termbuf'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const PC = 'plugins/coding'

test('the Coding tab modules are gone; the terminal pieces the card\'s Log needs stay', () => {
  for (const gone of ['BotCoding.tsx', 'CodeSessionPage.tsx', 'ActivityStream.tsx', 'CodingTerminals.tsx', 'rows.ts', 'view.ts', 'command.ts']) assert.ok(!fs.existsSync(path.join(R, PC, gone)), `${gone} is gone`)
  for (const kept of ['TermView.tsx', 'termbuf.ts', 'hooks.ts', 'api.ts', 'CodeDockHost.tsx']) assert.ok(fs.existsSync(path.join(R, PC, kept)), `${kept} stays`)
  assert.match(read(`${PC}/surfaces.tsx`), /from '\.\/CodeDockHost'/)
})

test('the terminal api and buffer helpers still export', () => {
  assert.equal(typeof newApi.terminalsApi, 'object')
  assert.equal(typeof newApi.terminalLabel, 'function')
  for (const n of [newApi, newTermbuf] as Record<string, unknown>[]) assert.ok(Object.keys(n).length > 0)
})

test('no core shell reaches into the removed Coding pages', () => {
  for (const f of ['components/StagePanels.tsx', 'components/Workers.tsx', 'components/Viewer.tsx', 'components/Composer.tsx']) assert.doesNotMatch(read(f), /plugins\/coding\/(BotCoding|CodeSessionPage|CodingTerminals|rows|command|ActivityStream)/, f)
  assert.doesNotMatch(read('components/StagePanels.tsx'), /'Coding'/)
})
