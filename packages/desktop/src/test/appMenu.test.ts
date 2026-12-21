import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_CHORDS } from '../shared/appChords'
import { applyPatches, buildAppMenu, MENU_EXEMPT, MENU_STATE0, menuPatches, parseMenuState, type AppMenuDeps } from '../main/appMenu'
import { toAccelerator, type MenuTpl } from '../main/menuLogic'

const noop = () => {}
const deps = (o: Partial<AppMenuDeps> = {}): AppMenuDeps => ({ mac: true, packaged: true, quit: { label: 'Quit Tabs', accelerator: 'Command+Q' }, flags: { warnBeforeQuit: false, showFullUrls: false }, state: () => MENU_STATE0, chord: noop, key: noop, nav: noop, web: noop, bookmark: noop, openFile: noop, updatesFromMenu: noop, updatesNow: noop, revealLogs: noop, reportIssue: noop, openHelp: noop, toggleSpell: noop, emoji: noop, devReload: noop, devTools: noop, ...o })
const walk = (items: MenuTpl[], f: (i: MenuTpl) => void): void => items.forEach((i) => { f(i); if (i.submenu) walk(i.submenu, f) })
const tree = (o?: Partial<AppMenuDeps>) => buildAppMenu(deps(o)) as unknown as MenuTpl[]

test('G-22: a packaged menu has no dev roles, has Help with role help, names Tabs, and gives Close ⌘W', () => {
  const t = tree(), roles: string[] = [], labels: string[] = []
  walk(t, (i) => { if (i.role) roles.push(String(i.role)); if (typeof i.label === 'string') labels.push(i.label) })
  assert.deepEqual(roles.filter((r) => /^(reload|forceReload|toggleDevTools)$/i.test(r)), [])
  assert.equal(t.some((i) => i.role === 'help'), true)
  assert.equal(t[0]!.label, 'Tabs')
  assert.equal(labels.some((l) => /Boathouse/.test(l)), false)
  const close = (t.find((i) => i.label === 'File')!.submenu as MenuTpl[]).find((i) => i.id === 'file.close')!
  assert.equal(close.accelerator, 'CmdOrCtrl+W')
  assert.equal((t[0]!.submenu as MenuTpl[]).some((i) => i.label === 'Settings…' && i.accelerator === 'CmdOrCtrl+,'), true)
})

test('G-22: every APP_CHORDS id has a menu item showing its chord, or is on the exempt list with a reason', () => {
  const shown = new Set<string>()
  walk(tree(), (i) => { if (typeof i.accelerator === 'string') shown.add(i.accelerator) })
  const missing = Object.entries(APP_CHORDS).filter(([id, c]) => !shown.has(toAccelerator(c)) && !(id in MENU_EXEMPT)).map(([id]) => id)
  assert.deepEqual(missing, [])
  for (const id of Object.keys(MENU_EXEMPT)) assert.ok(id in APP_CHORDS, `${id} on the exempt list is not a chord`)
})

test('a command item replays its own chord id; Close routes through the same path as the ⌘W chord', () => {
  const sent: string[] = []
  const t = tree({ chord: (id) => sent.push(id) })
  const find = (id: string) => { let r: MenuTpl | undefined; walk(t, (i) => { if (i.id === id) r = i }); return r! }
  ;(find('chord.new').click as () => void)(); (find('file.close').click as () => void)(); (find('chord.agent:3').click as () => void)()
  assert.deepEqual(sent, ['new', 'close', 'agent:3'])
})

test('state flips labels (rebuild) and flags (in place); close label follows the target', () => {
  const s = { ...MENU_STATE0, closeTarget: 'tab' as const, sidebar: false, stage: true, fullscreen: true, hasBrowserTab: true, canBack: false, layout: 'split' as const }
  const p = menuPatches(s, true), by = (id: string) => [...p.labels, ...p.flags].find((x) => x.id === id)!
  assert.equal(by('file.close').label, 'Close Tab'); assert.equal(by('view.sidebar').label, 'Show Sidebar'); assert.equal(by('view.stage').label, 'Hide Stage'); assert.equal(by('view.fullscreen').label, 'Exit Full Screen')
  assert.equal(by('history.back').enabled, false); assert.equal(by('history.forward').enabled, true); assert.equal(by('view.reload').enabled, true); assert.equal(by('layout.split').checked, true); assert.equal(by('dev.only').visible, false)
  assert.equal(menuPatches(MENU_STATE0, false).flags.find((x) => x.id === 'dev.only')!.visible, true)
  assert.equal(menuPatches({ ...MENU_STATE0, dev: true }, true).flags.find((x) => x.id === 'dev.only')!.visible, true)
  const out = applyPatches(tree(), [...p.labels, ...p.flags])
  let label = ''; walk(out, (i) => { if (i.id === 'file.close') label = String(i.label) })
  assert.equal(label, 'Close Tab')
})

test('parseMenuState keeps only known keys of the right type', () => {
  assert.deepEqual(parseMenuState({ sidebar: false, layout: 'full', closeTarget: 'x', evil: 1, stage: 'yes' }), { sidebar: false, layout: 'full' })
  assert.deepEqual(parseMenuState(null), {})
})

test('no accelerator repeats across the visible menu items, and no submenu shares a name with its parent item', () => {
  const seen = new Map<string, string>(), dup: string[] = []
  walk(tree(), (i) => {
    if (typeof i.accelerator !== 'string' || i.visible === false) return
    const k = i.accelerator.toLowerCase()
    if (seen.has(k)) dup.push(`${i.accelerator}: ${seen.get(k)} / ${String(i.label)}`); else seen.set(k, String(i.label))
  })
  assert.deepEqual(dup, [])
  walk(tree(), (i) => { for (const c of i.submenu ?? []) if (c.submenu && c.label === i.label) assert.fail(`${String(i.label)} repeats inside itself`) })
  const go = tree().find((i) => i.label === 'Go')!.submenu as MenuTpl[]
  assert.equal(go.some((i) => i.label === 'Coding Actions'), true)
})

test('KB-1: View > Hide Sidebar shows ⌘B (Ctrl+B off the Mac) and its click replays the hidesidebar chord (works in editors); ⌃⌘S and ⌘\\ are exempt second keys', () => {
  for (const mac of [true, false]) {
    const sent: string[] = []
    const t = tree({ mac, chord: (id) => sent.push(id) })
    let item: MenuTpl | undefined
    walk(t, (i) => { if (i.id === 'view.sidebar') item = i })
    assert.equal(item!.accelerator, 'CmdOrCtrl+B', `mac=${mac}`)
    ;(item!.click as () => void)()
    assert.deepEqual(sent, ['hidesidebar'], 'the click replays ⌘\\, which works while typing (⌘B is bold in an editor)')
  }
  assert.ok('sidebar2' in MENU_EXEMPT && 'hidesidebar' in MENU_EXEMPT && !('sidebar' in MENU_EXEMPT))
  const shown = new Set<string>()
  walk(tree(), (i) => { if (typeof i.accelerator === 'string') shown.add(i.accelerator) })
  assert.equal(shown.has(toAccelerator(APP_CHORDS.sidebar2!)), false, 'the second keys are not shown')
  assert.equal(shown.has(toAccelerator(APP_CHORDS.hidesidebar!)), false)
})
