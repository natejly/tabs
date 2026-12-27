import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADVANCED_PAGES, ALIASES, SETTINGS_PAGES } from '../renderer/src/lib/nav'
import { SHORTCUTS } from '../renderer/src/lib/shortcuts'

// Changing Settings layout or shortcuts? Update this snapshot deliberately.
test('Settings layout and shortcut registry are frozen', () => {
  assert.deepEqual([...SETTINGS_PAGES], ['general', 'notifications', 'appearance', 'chat', 'browser', 'backends', 'models', 'coding', 'coding/sessions', 'coding/git', 'coding/view', 'usage', 'safety', 'connections', 'shortcuts', 'voice', 'snapshots', 'archive', 'data', 'advanced', 'labs', 'about', 'advanced/tuning', 'advanced/engines', 'advanced/server'])
  assert.deepEqual([...ADVANCED_PAGES], ['advanced/tuning', 'advanced/engines', 'advanced/server'])
  assert.deepEqual(Object.keys(ALIASES), ['activity', 'health', 'keybindings', 'privacy', 'tools', 'integrations', 'advanced/computer', 'advanced/logs'])
  assert.deepEqual(SHORTCUTS, {
    new: { key: 'N' }, open: { key: 'K' }, settings: { key: ',' }, stop: { key: '.' }, stage: { key: 'I' }, chatkey: { key: 'U' }, fullkey: { key: 'O' }, details: { key: 'I', shift: true }, files: { key: 'E', shift: true },
    newnote: { key: 'N', shift: true }, approval: { key: 'A', shift: true }, code: { key: 'C', shift: true }, composer: { key: 'L' }, sidebar: { key: 'B' }, hidesidebar: { key: '\\' }, find: { key: 'F' }, findnext: { key: 'G' }, findprev: { key: 'G', shift: true }, findsel: { key: 'E' }, thread: { key: 'T' }, reopen: { key: 'T', shift: true }, settle: { key: 'S', shift: true }, modelprev: { key: 'ARROWUP', shift: true }, modelnext: { key: 'ARROWDOWN', shift: true },
    bookmark: { key: 'D' }, bookmarkall: { key: 'D', shift: true }, downloads: { key: 'J', shift: true }, openeditor: { key: 'O', shift: true }, wsmode: { key: 'X', shift: true }, // P94 bookmarks, P47 downloads, P37 editor and worktree mode
    close: { key: 'W' }, history: { key: 'Y' }, layout: { key: 'B', shift: true }, back: { key: '[' }, forward: { key: ']' },
    split: { key: '\\', shift: true }, prevtab: { key: '[', shift: true }, nexttab: { key: ']', shift: true },
    // ⌘1-9 open the Nth Bot (no clash: tabs step with ⌘⇧[ ⌘⇧] and Ctrl+Tab, sections use Ctrl+1-3)
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`agent:${n}`, { key: String(n) }])),
  })
})
