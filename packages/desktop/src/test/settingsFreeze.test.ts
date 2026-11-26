import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADVANCED_PAGES, ALIASES, SETTINGS_PAGES } from '../renderer/src/lib/nav'
import { SHORTCUTS } from '../renderer/src/lib/shortcuts'

// Changing Settings layout or shortcuts? Update this snapshot deliberately.
test('Settings layout and shortcut registry are frozen', () => {
  assert.deepEqual([...SETTINGS_PAGES], ['general', 'models', 'safety', 'connections', 'voice', 'advanced', 'advanced/tuning', 'advanced/engines', 'advanced/server'])
  assert.deepEqual([...ADVANCED_PAGES], ['advanced/tuning', 'advanced/engines', 'advanced/server'])
  assert.deepEqual(Object.keys(ALIASES), ['activity', 'health', 'privacy', 'usage', 'advanced/computer', 'advanced/logs'])
  assert.deepEqual(SHORTCUTS, {
    new: { key: 'N' }, open: { key: 'K' }, settings: { key: ',' }, stop: { key: '.' }, details: { key: 'I' }, dev: { key: 'T', shift: true }, files: { key: 'E', shift: true },
    newnote: { key: 'N', shift: true }, composer: { key: 'L' }, sidebar: { key: 'B' }, hidesidebar: { key: '\\' }, find: { key: 'F' }, thread: { key: 'T' },
    close: { key: 'W' }, chatdrawer: { key: 'J' }, layout: { key: 'B', shift: true },
    prevtab: { key: '[' }, nexttab: { key: ']' }, split: { key: '\\', shift: true },
    // ⌘1-9 open the Nth Bot (no clash: Browser tabs use ⌘[ ⌘], sections use Ctrl+1-9)
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`agent:${n}`, { key: String(n) }])),
  })
})
