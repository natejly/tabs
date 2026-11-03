import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldChunker from '../renderer/src/lib/meetings/chunker'
import * as oldExpand from '../renderer/src/lib/meetings/expand'
import * as oldPrefs from '../renderer/src/lib/meetings/prefs'
import * as oldText from '../renderer/src/lib/meetings/text'
import * as oldWav from '../renderer/src/lib/meetings/wav'
import * as newChunker from '../renderer/src/plugins/meetings/lib/chunker'
import * as newExpand from '../renderer/src/plugins/meetings/lib/expand'
import * as newPrefs from '../renderer/src/plugins/meetings/lib/prefs'
import * as newText from '../renderer/src/plugins/meetings/lib/text'
import * as newWav from '../renderer/src/plugins/meetings/lib/wav'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const LIBS = ['captureSlot', 'chunker', 'expand', 'mock', 'prefs', 'recorder', 'text', 'upcoming', 'uploadQueue', 'wav']
const COMPONENTS = ['LiveStatus.tsx', 'MeetingHost.tsx', 'MeetingPage.tsx', 'StartMeetingDialog.tsx', 'command.ts', 'hooks.ts']

test('pure libs: old path re-exports the same objects as the plugin path', () => {
  for (const [o, n] of [[oldChunker, newChunker], [oldExpand, newExpand], [oldPrefs, newPrefs], [oldText, newText], [oldWav, newWav]] as const) {
    const names = Object.keys(n)
    assert.ok(names.length > 0)
    for (const k of names) assert.equal((o as Record<string, unknown>)[k], (n as Record<string, unknown>)[k], k)
  }
})

test('every lib moved to plugins/meetings/lib and the old path is a shim', () => {
  for (const f of LIBS) {
    assert.ok(fs.existsSync(path.join(R, `plugins/meetings/lib/${f}.ts`)), f)
    assert.equal(read(`lib/meetings/${f}.ts`).trim(), `export * from '../../plugins/meetings/lib/${f}'`)
  }
})

test('every component moved to plugins/meetings and the old path is a shim', () => {
  for (const f of COMPONENTS) {
    assert.ok(fs.existsSync(path.join(R, `plugins/meetings/${f}`)), f)
    assert.match(read(`components/meetings/${f}`), new RegExp(`^export \\* from '\\.\\./\\.\\./plugins/meetings/${f.replace(/\.tsx?$/, '')}'`))
  }
})

test('plugin files import the new paths, not the old shims', () => {
  for (const f of ['widgets.tsx', 'surfaces.tsx', 'MeetingsView.tsx', 'MeetingsSettings.tsx']) {
    assert.doesNotMatch(read(`plugins/meetings/${f}`), /lib\/meetings\/|components\/meetings\//, f)
  }
})
