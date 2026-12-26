// LGR-7: the rail foot is exactly + (New Bot), Library, Settings, in glass and classic, and every removed item has a new home.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { APP_CHORDS } from '../shared/appChords'
import { buildAppMenu, MENU_STATE0, type AppMenuDeps } from '../main/appMenu'
import type { MenuTpl } from '../main/menuLogic'
import { createPluginHost, retiredSlotWarning } from '../renderer/src/lib/pluginHost'
import { summarize } from '../renderer/src/lib/updates'

const rd = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const rr = (f: string) => rd(`renderer/src/${f}`)
const sidebar = rr('components/Sidebar.tsx')
const foot = sidebar.slice(sidebar.indexOf('<div className="rail-nav">') + '<div className="rail-nav">'.length, sidebar.indexOf('{menu && <ContextMenu'))

const noop = () => {}
const deps = (o: Partial<AppMenuDeps> = {}): AppMenuDeps => ({ mac: true, packaged: true, quit: { label: 'Quit Tabs', accelerator: 'Command+Q' }, flags: { warnBeforeQuit: false, showFullUrls: false }, state: () => MENU_STATE0, chord: noop, key: noop, nav: noop, web: noop, bookmark: noop, openFile: noop, updatesFromMenu: noop, updatesNow: noop, revealLogs: noop, reportIssue: noop, openHelp: noop, toggleSpell: noop, emoji: noop, devReload: noop, devTools: noop, ...o })
const items = (o?: Partial<AppMenuDeps>): MenuTpl[] => {
  const out: MenuTpl[] = []
  const walk = (xs: MenuTpl[]) => xs.forEach((i) => { out.push(i); if (i.submenu) walk(i.submenu) })
  walk(buildAppMenu(deps(o)) as unknown as MenuTpl[])
  return out
}
const press = (i: MenuTpl): void => (i.click as (...a: unknown[]) => void)({}, undefined, {})

test('the foot renders exactly + / Library / Settings, in that order, in both modes (no glass branch)', () => {
  const tiles = [...foot.matchAll(/<Tile\b[^>]*?label=\{([^}]+)\}/g)].map((m) => m[1])
  assert.deepEqual(tiles, ["t('New Bot')", 'FOOT[0].label', 'FOOT[1].label'])
  assert.equal([...foot.matchAll(/<button\b/g)].length, 0, 'no other button in the foot')
  assert.doesNotMatch(foot, /glass/, 'the same three buttons with glass on and off')
  assert.doesNotMatch(foot, /Search|omnibox|Pull requests|Issues|Usage|PluginPanels|rail-nav"|More|MenuTrigger|Update"|DuoIcon name="(search|pr|issue|usage|update)"/)
})

test('no overflow code, footer-link prefs or More tile is left anywhere in the rail', () => {
  assert.doesNotMatch(sidebar, /fitFoot|footSlots|railFooter|railFoot\b|slot="rail-nav"|usePanelCount|rail-more|kind: 'footer'|useFooterHidden/)
  for (const f of ['lib/railFooter.ts', 'lib/railFoot.ts']) assert.equal(existsSync(new URL(`../renderer/src/${f}`, import.meta.url)), false, f)
  assert.equal(existsSync(new URL('./railFoot.test.ts', import.meta.url)), false)
  const settings = rr('pages/Settings.tsx')
  assert.doesNotMatch(settings, /railFooter|SidebarLinkSwitches|Sidebar links/)
  assert.doesNotMatch(readFileSync(new URL('../../../protocol/src/settings-registry.ts', import.meta.url), 'utf8'), /appearance\.sidebar-links/)
})

test('home 1: Search (the omnibox) is a menu-bar item (File > Open…) with the same chord, and the palette runs it', () => {
  const open = items().find((i) => i.id === 'chord.open')!
  assert.equal(open.label, 'Open…')
  assert.equal(open.accelerator, 'CmdOrCtrl+K')
  assert.equal(APP_CHORDS.open, 'Mod+K')
  let ran = ''
  press(items({ chord: (id) => { ran = id } }).find((i) => i.id === 'chord.open')!)
  assert.equal(ran, 'open')
  assert.match(rr('context.tsx'), /e\.key\.toLowerCase\(\) === 'k'[^\n]*emit\('omnibox'\)/)
})

test('home 3: Usage is the first thing on Settings > Models', () => {
  const s = rr('pages/Settings.tsx')
  const models = s.slice(s.indexOf("cur === 'models'"))
  assert.ok(models.indexOf('<UsageToday') > 0 && models.indexOf('<UsageToday') < models.indexOf('<ModelDefaults'), 'Usage comes before the model defaults')
  assert.match(models, /onUsage=\{\(\) => setUsage\(true\)\}/)
  assert.match(rr('pages/SettingsSpending.tsx'), /t\('Open usage'\)/)
})

test('home 4: the update badge dot shows only while an update is ready, and Check for Updates… opens the Update dialog', () => {
  assert.match(foot, /\{upd\.show && <span className="rail-update-dot"/)
  assert.match(foot, /description=\{upd\.show \?/)
  assert.equal(summarize(null, null, []).show, false)
  assert.equal(summarize({ phase: 'idle' } as never, null, []).show, false)
  assert.equal(summarize({ phase: 'ready' } as never, null, []).show, true)
  assert.match(sidebar, /on\('open-update', \(\) => setUpdating\(true\)\)/)
  assert.match(sidebar, /\{updating && <UpdateEverything/)
  // Settings shows the update with its button at the top of the page, and the button opens the same dialog.
  assert.match(rr('pages/Settings.tsx'), /<UpdateReady \/>/)
  assert.match(rr('pages/UpdateReady.tsx'), /emit\('open-update'\)/)
  // Both menu entries navigate to it (main/index.ts), not a native dialog.
  const main = rd('main/index.ts')
  assert.match(main, /updatesFromMenu: \(\) => \{ void checkForUpdates\(\)\.catch\(\(\) => \{\}\); navigate\('update:open'\) \}/)
  assert.match(main, /updatesNow: \(\) => \{ void checkForUpdates\(\)\.catch\(\(\) => \{\}\); navigate\('update:open'\) \}/)
  assert.match(rr('context.tsx'), /v === 'update:open'\) emit\('open-update'\)/)
  assert.equal(items().filter((i) => i.label === 'Check for Updates…').length, 2)
})

test('home 5: the waiting list has a Window-menu door, the Dock keeps its count, the bell is gone from the rail', () => {
  const navs: string[] = []
  const win = items({ nav: (v) => navs.push(v) }).find((i) => i.label === 'Waiting for You')!
  press(win)
  assert.deepEqual(navs, ['waiting:open'])
  assert.match(rr('context.tsx'), /v === 'waiting:open'\) emit\('open-waiting'\)/)
  const surfaces = rr('plugins/waiting/surfaces.tsx')
  assert.match(surfaces, /on\('open-waiting'/)
  assert.doesNotMatch(surfaces, /WaitingBell|rail-waiting/)
  assert.match(rr('plugins/waiting/index.ts'), /id: 'host', kind: 'panel', slot: 'shell'/)
  assert.match(rd('main/tray.ts'), /dock\?\.setBadge\(badgeLabel\(state\.approvals\.size/)
  assert.match(sidebar, /rail-count/, 'Bot tiles keep their own waiting marks')
})

test('home 5: registering rail-nav logs a Dev mode warning naming the plugin (and nothing outside Dev mode)', () => {
  const run = (dev: boolean) => {
    const seen: string[] = []
    const h = createPluginHost({ dev: () => dev, warn: (m) => seen.push(m) })
    h.add({ id: 'acme', screens: [{ id: 'x', kind: 'panel', slot: 'rail-nav' }, { id: 'y', kind: 'panel', slot: 'shell' }] })
    h.setEnabled('acme', true)
    h.setEnabled('acme', false); h.setEnabled('acme', true)
    return seen
  }
  const on = run(true)
  assert.equal(on.length, 1, 'once per plugin and slot')
  assert.match(on[0]!, /"acme".*"rail-nav"/)
  assert.deepEqual(run(false), [])
  assert.equal(retiredSlotWarning('a', 'shell'), null)
  assert.match(rd('../../../docs/PLUGINS.md'), /`rail-nav` slot is retired/)
})
