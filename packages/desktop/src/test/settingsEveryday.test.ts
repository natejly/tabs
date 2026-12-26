import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { searchRemoved, searchSettings } from '@boathouse/protocol'

const src = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')

test('the phone alerts switch never silences desktop notifications', () => {
  for (const f of ['main/events.ts', 'main/notify.ts']) assert.doesNotMatch(src(f), /budget\??\.ntfy|state\.notify/, f)
})

test('search still answers for the rows that left General, Appearance and Keybindings', () => {
  for (const q of ['new bot', 'bot names', 'check power']) assert.ok(searchRemoved(q).length > 0, q)
  const ids = (q: string): string[] => searchSettings(q).map((x) => x.id)
  assert.ok(ids('quit shortcut').includes('general.hold-to-quit'))
  assert.ok(ids('hide the sidebar').includes('shortcuts.keybindings'))
  assert.ok(ids('response streaming').includes('chat.response-streaming'))
  assert.ok(ids('tool calls to keep').includes('chat.tool-call-filter'))
})
