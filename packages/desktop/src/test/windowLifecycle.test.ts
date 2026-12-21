import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { closeAction, type CloseState } from '../shared/closeAction'

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const st = (o: Partial<CloseState> = {}): CloseState => ({ active: true, shown: true, target: 'item', web: false, lastTab: false, ...o })

test('⌘W: a tab closes, a Browser last tab takes the window, nothing closable hides the Stage, then the window closes (NM-017)', () => {
  assert.equal(closeAction(st()), 'close-tab')
  assert.equal(closeAction(st({ web: true })), 'close-tab', 'a Browser tab with others left')
  assert.equal(closeAction(st({ web: true, lastTab: true })), 'close-tab-and-window', "Chrome: the last tab takes the window")
  assert.equal(closeAction(st({ lastTab: true })), 'close-tab', 'a thread tab never closes the window')
  assert.equal(closeAction(st({ target: 'none' })), 'hide-stage')
  assert.equal(closeAction(st({ target: 'pinned' })), 'hide-stage', 'a pinned page is not closable here')
  assert.equal(closeAction(st({ shown: false, target: 'none' })), 'close-window', 'Stage already away: the window')
  assert.equal(closeAction(st({ active: false })), 'close-window', 'Settings or another page in front')
})

test('the key falls through to the window when no listener claims it', () => {
  const ctx = src('renderer/src/context.tsx')
  assert.match(ctx, /const d = \{ web: inWebTab\(e\.target\), handled: false \}; emit\('close-focus', d\); if \(!d\.handled\) window\.close\(\)/)
  assert.match(src('renderer/src/components/Stage.tsx'), /detail\.handled = true/)
})

test('⌘Q quits at once: Warn before quitting is off by default everywhere it is read (NM-017)', () => {
  assert.equal(DEFAULT_SETTINGS.warnBeforeQuit, false)
  assert.match(src('main/state.ts'), /warnBeforeQuit: false/)
  assert.match(src('main/events.ts'), /state\.warnBeforeQuit = body\.warnBeforeQuit === true/)
  assert.match(src('../../server/src/settings.ts'), /warnBeforeQuit: s\.warnBeforeQuit === true/)
  assert.match(src('main/index.ts'), /enabled: \(\) => state\.warnBeforeQuit &&/, 'hold-to-quit still gates on the setting')
  const quit = src('main/windowLifecycle.ts')
  assert.match(quit, /!deps\.enabled\(\) \|\| gate\(Date\.now\(\)\) === 'quit'\) deps\.quit\(\)/, 'a disabled gate quits on the first press')
})

test('a Dock click brings the window back without stealing activation; a request from another app does (NM-019)', () => {
  const idx = src('main/index.ts')
  assert.match(idx, /app\.on\('activate', \(\) => showFront\(false\)\)/)
  assert.match(idx, /function showMain\(\) \{ showFront\(true\) \}/)
  assert.match(idx, /if \(steal && process\.platform === 'darwin'\) app\.focus/)
  assert.match(idx, /hideWindow\(win\)/)
})

test('the app UI never scales on the main window (NM-019)', () => {
  const w = src('main/window.ts')
  assert.match(w, /setVisualZoomLevelLimits\(1, 1\)/)
  assert.match(w, /'zoom-changed'.*setZoomLevel\(0\)/)
})
