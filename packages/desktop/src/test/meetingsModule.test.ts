import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newChunker from '../renderer/src/plugins/meetings/lib/chunker'
import * as newExpand from '../renderer/src/plugins/meetings/lib/expand'
import * as newPrefs from '../renderer/src/plugins/meetings/lib/prefs'
import * as newText from '../renderer/src/plugins/meetings/lib/text'
import * as newWav from '../renderer/src/plugins/meetings/lib/wav'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')
const LIBS = ['captureSlot', 'chunker', 'expand', 'mock', 'prefs', 'recorder', 'text', 'upcoming', 'uploadQueue', 'wav']
const COMPONENTS = ['LiveStatus.tsx', 'MeetingHost.tsx', 'MeetingPage.tsx', 'StartMeetingDialog.tsx', 'command.ts', 'hooks.ts']

test('pure libs export values', () => {
  for (const n of [newChunker, newExpand, newPrefs, newText, newWav]) assert.ok(Object.keys(n).length > 0)
})

test('every lib moved to plugins/meetings/lib and the old path is gone', () => {
  for (const f of LIBS) {
    assert.ok(fs.existsSync(path.join(R, `plugins/meetings/lib/${f}.ts`)), f)
    assert.ok(!fs.existsSync(path.join(R, `lib/meetings/${f}.ts`)), f)
  }
})

test('every component moved to plugins/meetings and the old path is gone', () => {
  for (const f of COMPONENTS) {
    assert.ok(fs.existsSync(path.join(R, `plugins/meetings/${f}`)), f)
    assert.ok(!fs.existsSync(path.join(R, `components/meetings/${f}`)), f)
  }
})

test('plugin files import the new paths, not the old shims', () => {
  for (const f of ['widgets.tsx', 'surfaces.tsx', 'MeetingsView.tsx', 'MeetingsSettings.tsx']) {
    assert.doesNotMatch(read(`plugins/meetings/${f}`), /lib\/meetings\/|components\/meetings\//, f)
  }
})
