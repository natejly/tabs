// The application menu, built explicitly (NM-016). Pure: no electron imports, so a test loads it directly and a template dump shows exactly what ships.
// Every command item is generated from APP_CHORDS plus the label tables below; a click replays the chord into the window (the renderer's key handlers run it as if typed), so a new chord
// needs one line here and nothing in the renderer. Accelerators are display only (registerAccelerator: false): the renderer owns the keys. Native roles keep the system's own keys.
import type { MenuItemConstructorOptions } from 'electron'
import { APP_CHORDS, SECTION_COUNT } from '../shared/appChords'
import { msg } from '../shared/i18n'
import { BAR_ITEM, bookmarksSubmenu } from './bookmarksMenuLogic'
import { toAccelerator, type MenuTpl } from './menuLogic'

export type CloseTarget = 'tab' | 'thread' | 'window'
export type MenuLayout = 'chat' | 'split' | 'full'
/** What the menu needs to know about the window (the renderer sends it, throttled: App.tsx useMenuState; `fullscreen` comes from main). The menu is built once; state only flips labels, checks and enabled flags. */
export interface MenuState { canBack: boolean; canForward: boolean; hasBrowserTab: boolean; hasThread: boolean; sidebar: boolean; stage: boolean; layout: MenuLayout; fullscreen: boolean; closeTarget: CloseTarget; dev: boolean; /** The scope (family) of the page in front, '' for none (renderer lib/tabScope.ts). */ scope: string; /** A coding session tab is current: the Coding Actions items act on it. */ sessionFront: boolean }
export const MENU_STATE0: MenuState = { canBack: true, canForward: true, hasBrowserTab: false, hasThread: false, sidebar: true, stage: false, layout: 'chat', fullscreen: false, closeTarget: 'window', dev: false, scope: '', sessionFront: false }

const FLAGS = ['canBack', 'canForward', 'hasBrowserTab', 'hasThread', 'sidebar', 'stage', 'fullscreen', 'dev', 'sessionFront'] as const
/** A menu state from an IPC payload: only known keys of the right type survive. */
export function parseMenuState(x: unknown): Partial<MenuState> {
  const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}, out: Partial<MenuState> = {}
  for (const k of FLAGS) if (typeof o[k] === 'boolean') out[k] = o[k] as boolean
  if (o.layout === 'chat' || o.layout === 'split' || o.layout === 'full') out.layout = o.layout
  if (o.closeTarget === 'tab' || o.closeTarget === 'thread' || o.closeTarget === 'window') out.closeTarget = o.closeTarget
  if (typeof o.scope === 'string' && o.scope.length <= 32 && /^[a-z0-9-]*$/.test(o.scope)) out.scope = o.scope
  return out
}

export const CLOSE_LABEL: Record<CloseTarget, string> = { tab: msg('Close Tab'), thread: msg('Close Thread'), window: msg('Close Window') }
/** The id of every item whose label or flags follow the state. */
export const ID = { close: 'file.close', sidebar: 'view.sidebar', stage: 'view.stage', fullscreen: 'view.fullscreen', reload: 'view.reload', hardReload: 'view.hardReload', stop: 'view.stop', back: 'history.back', forward: 'history.forward', spell: 'edit.spell', devOnly: 'dev.only', layoutChat: 'layout.chat', layoutSplit: 'layout.split', layoutFull: 'layout.full', zoom: 'view.zoom' } as const

export interface Patch { id: string; label?: string; enabled?: boolean; visible?: boolean; checked?: boolean }
/** Label patches (they need a rebuild: Electron's menu delegate reads enabled, checked and visible live, never the label) and flag patches (applied in place). Pure. */
export function menuPatches(s: MenuState, packaged: boolean): { labels: Patch[]; flags: Patch[] } {
  const labels: Patch[] = [
    { id: ID.close, label: CLOSE_LABEL[s.closeTarget] },
    { id: ID.sidebar, label: s.sidebar ? msg('Hide Sidebar') : msg('Show Sidebar') },
    { id: ID.stage, label: s.stage ? msg('Hide Stage') : msg('Show Stage') },
    { id: ID.fullscreen, label: s.fullscreen ? msg('Exit Full Screen') : msg('Enter Full Screen') },
  ]
  const web = s.hasBrowserTab
  const flags: Patch[] = [
    { id: ID.reload, enabled: web }, { id: ID.hardReload, enabled: web }, { id: ID.stop, enabled: web }, { id: ID.zoom, enabled: web },
    { id: ID.back, enabled: !web || s.canBack }, { id: ID.forward, enabled: !web || s.canForward },
    { id: ID.layoutChat, checked: s.layout === 'chat' }, { id: ID.layoutSplit, checked: s.layout === 'split' }, { id: ID.layoutFull, checked: s.layout === 'full' },
    ...CODING_IDS.map((id) => ({ id, enabled: SCOPE_ONLY.includes(id) ? s.scope === 'coding' : s.sessionFront })),
    ...[ID.devOnly, `${ID.devOnly}.sep`, `${ID.devOnly}.tools`].map((id) => ({ id, visible: !packaged || s.dev })),
  ]
  return { labels, flags }
}
/** The tree with the patches applied (ids matched at any depth). Returns a new tree; an item an id does not name is untouched. */
export function applyPatches<T extends MenuTpl>(items: T[], patches: Patch[]): T[] {
  return items.map((it) => {
    const p = patches.filter((x) => x.id === it.id), { id: _i, ...rest } = Object.assign({}, ...p) as Patch
    return { ...it, ...rest, ...(it.submenu ? { submenu: applyPatches(it.submenu, patches) } : {}) } as T
  })
}

/** The labels, by chord id, of the command items. Order is the menu order. */
const FILE = [['new', 'New Chat'], ['newnote', 'New Note']] as const
const FILE2 = [['open', 'Open…'], ['popout', 'Pop Out'], ['pinthread', 'Pin Thread']] as const
const GO = [['files', 'Library'], ['details', 'Details'], ['code', 'Coding'], ['approval', 'Next Approval'], ['composer', 'Focus Message Box'], ['prevbot', 'Previous Bot'], ['nextbot', 'Next Bot'], ['stop', 'Stop Run'], ['settle', 'Settle Session']] as const
const CODING = [['openeditor', 'Open in Editor'], ['copypr', 'Copy PR Link'], ['copyprnum', 'Copy PR Number'], ['wsmode', 'Switch Workspace Mode'], ['wtthread', 'New Worktree Thread'], ['modelprev', 'Previous Provider'], ['modelnext', 'Next Provider']] as const
/** Go > Coding Actions: each item follows the place its handler acts. Open in Editor, PR link and number, New Worktree Thread (SessionKeys) and Previous/Next Provider (the session's model picker) need the session in front. Switch Workspace Mode is handled by the start box in the Sessions pane, so it follows the coding scope. */
export const CODING_IDS: readonly string[] = CODING.map(([id]) => `chord.${id}`)
const SCOPE_ONLY: readonly string[] = ['chord.wsmode']
const PANES = [['split', 'Split with Previous Tab'], ['splitright', 'Split Right'], ['splitdown', 'Split Below'], ['prevpane', 'Previous Pane'], ['nextpane', 'Next Pane']] as const
const APPEARANCE = [['theme', 'Theme…'], ['thememode', 'Cycle Appearance'], ['themeeditor', 'Theme Editor…'], ['themerescue', 'Theme Rescue']] as const
const SECTION_NAMES = [msg('Chat'), msg('Library'), msg('Settings')]

/** Chords that have no menu item of their own and why: a second key for a command that has one (shown in the item), or a switcher key whose verbs are the Tab menu's. */
export const MENU_EXEMPT: Record<string, string> = {
  sidebar2: 'second key of the sidebar toggle (⌃⌘S, Mac only; the item shows ⌘B)', hidesidebar: 'second key of the sidebar toggle', chatonly: 'second key of chatkey (Chat Only)', splitlayout: 'second key of stage (Split)', fulllayout: 'second key of fullkey (Full)',
  ctrltab: 'recent-tab switcher key (Select Next Tab is the menu verb)', ctrltabback: 'recent-tab switcher key', pgprev: 'Control-PageUp step, same verb as Select Previous Tab', pgnext: 'Control-PageDown step, same verb as Select Next Tab',
  dev: 'Dev mode item shows the chord', back: 'History > Back shows the chord', forward: 'History > Forward shows the chord',
}

export interface AppMenuDeps {
  mac: boolean
  packaged: boolean
  /** The Quit item: Electron's role, or the hold-to-quit wrapper from index.ts. */
  quit: MenuItemConstructorOptions
  flags: { warnBeforeQuit: boolean; showFullUrls: boolean }
  state(): MenuState
  /** Replay a chord into the window: `id` the app command (its effective key), `key` a literal chord ("Mod+R"). */
  chord(id: string): void
  key(chord: string): void
  nav(view: string): void
  web(d: string): void
  bookmark(act: string): void
  openFile(): void
  updatesFromMenu(): void
  updatesNow(): void
  revealLogs(): void
  reportIssue(): void
  openHelp(): void
  toggleSpell(): void
  emoji(): void
  devReload(): void
  devTools(): void
}

const sep = (): MenuItemConstructorOptions => ({ type: 'separator' })
const acc = (chord: string | undefined, mac = true): { accelerator?: string; registerAccelerator: false } => (chord && (mac || !chord.startsWith('Ctrl+Mod')) ? { accelerator: toAccelerator(chord), registerAccelerator: false } : { registerAccelerator: false })

/** The whole menu bar, English labels (main/appKeys.ts localizes them and applies the owner's rebound keys). */
export function buildAppMenu(d: AppMenuDeps): MenuItemConstructorOptions[] {
  const C = APP_CHORDS
  const cmd = (id: string, label: string, extra: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions => ({ id: `chord.${id}`, label: msg(label), ...acc(C[id], d.mac), click: () => d.chord(id), ...extra })
  const lit = (label: string, click: () => void, accelerator?: string, extra: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions => ({ label: msg(label), click, ...(accelerator ? { accelerator, registerAccelerator: false } : {}), ...extra })
  const web = (d2: string) => () => d.web(d2)
  const tab = (label: string, a: string, accelerator?: string): MenuItemConstructorOptions => lit(label, () => d.web(`tab:${a}`), accelerator)
  const st = (): MenuState => d.state()

  const app: MenuItemConstructorOptions = { label: 'Tabs', submenu: [
    { role: 'about', label: msg('About Tabs') }, lit('Check for Updates…', d.updatesFromMenu), sep(),
    { id: 'chord.settings', label: msg('Settings…'), ...acc(C.settings), click: () => d.nav('settings') },
    lit('Clear Browsing Data…', () => d.nav('settings:browser#general.browser-history'), 'CmdOrCtrl+Shift+Backspace'),
    lit('Import Bookmarks and Settings…', () => d.nav('settings:browser')),
    { label: msg('Warn Before Quitting'), type: 'checkbox', checked: d.flags.warnBeforeQuit, click: () => d.nav('pref:warn-quit') }, sep(),
    { role: 'services', label: msg('Services') }, sep(),
    { role: 'hide', label: msg('Hide Tabs') }, { role: 'hideOthers', label: msg('Hide Others') }, { role: 'unhide', label: msg('Show All') }, sep(),
    d.quit,
  ] }

  const file: MenuItemConstructorOptions = { label: msg('File'), submenu: [
    ...FILE.map(([id, l]) => cmd(id, l)),
    lit('New Window', () => d.nav('browser:window'), 'CmdOrCtrl+Alt+N'), lit('New Private Window', () => d.nav('browser:private-window'), 'CmdOrCtrl+Alt+Shift+N'), sep(),
    ...FILE2.slice(0, 1).map(([id, l]) => cmd(id, l)), lit('Open File…', d.openFile), lit('Open Location…', web('open-location')), sep(),
    ...FILE2.slice(1).map(([id, l]) => cmd(id, l)), sep(),
    cmd('close', CLOSE_LABEL.window, { id: ID.close }), { role: 'close', label: msg('Close Window'), accelerator: 'CmdOrCtrl+Shift+W' }, sep(),
    lit('Save Page As…', web('save-page')), lit('Save as PDF…', web('save-pdf')), sep(),
    lit('Print…', web('print'), 'CmdOrCtrl+P'),
    ...(d.mac ? [] : [sep(), d.quit]),
  ] }

  const edit: MenuItemConstructorOptions = { label: msg('Edit'), submenu: [
    { role: 'undo' }, { role: 'redo' }, sep(),
    { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle', label: msg('Paste and Match Style') }, { role: 'delete' }, { role: 'selectAll' }, sep(),
    { label: msg('Find'), submenu: [
      lit('Find…', web('find'), toAccelerator(C.find!)), lit('Find Next', web('find-next'), toAccelerator(C.findnext!)), lit('Find Previous', web('find-prev'), toAccelerator(C.findprev!)), lit('Use Selection for Find', web('find-sel'), toAccelerator(C.findsel!)),
    ] },
    { label: msg('Spelling'), submenu: [{ id: ID.spell, label: msg('Check Spelling While Typing'), type: 'checkbox', checked: true, click: d.toggleSpell }] },
    { label: msg('Substitutions'), submenu: [{ role: 'showSubstitutions' }, sep(), { role: 'toggleSmartQuotes' }, { role: 'toggleSmartDashes' }, { role: 'toggleTextReplacement' }] },
    { label: msg('Speech'), submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] },
    sep(), { label: msg('Emoji & Symbols'), accelerator: 'Ctrl+Command+Space', registerAccelerator: false, click: d.emoji },
  ] }

  const layout = (id: string, label: string, ch: string): MenuItemConstructorOptions => cmd(ch, label, { id, type: 'checkbox', checked: false })
  const view: MenuItemConstructorOptions = { label: msg('View'), submenu: [
    // Shows ⌘B, but the click replays ⌘\ (hidesidebar): ⌘B is bold in the editors, ⌘\ works while typing.
    cmd('sidebar', 'Hide Sidebar', { id: ID.sidebar, click: () => d.chord('hidesidebar') }),
    { id: ID.stage, label: msg('Show Stage'), click: () => d.chord(st().stage ? 'chatkey' : 'stage') },
    { label: msg('Layout'), submenu: [layout(ID.layoutChat, 'Chat Only', 'chatkey'), layout(ID.layoutSplit, 'Split', 'stage'), layout(ID.layoutFull, 'Full', 'fullkey'), sep(), cmd('layout', 'Cycle Layouts')] },
    { label: msg('Panes'), submenu: PANES.map(([id, l]) => cmd(id, l)) },
    { label: msg('Appearance'), submenu: APPEARANCE.map(([id, l]) => cmd(id, l)) }, sep(),
    { id: ID.stop, label: msg('Stop'), click: web('stop') },
    { id: ID.reload, label: msg('Reload This Page'), accelerator: 'CmdOrCtrl+R', registerAccelerator: false, click: () => d.key('Mod+R') },
    { id: ID.hardReload, label: msg('Hard Reload'), accelerator: 'CmdOrCtrl+Shift+R', registerAccelerator: false, click: web('hard-reload') }, sep(),
    { id: ID.zoom, label: msg('Actual Size'), accelerator: 'CmdOrCtrl+0', click: web('zoom-reset') }, { label: msg('Zoom In'), accelerator: 'CmdOrCtrl+Plus', click: web('zoom-in') }, { label: msg('Zoom Out'), accelerator: 'CmdOrCtrl+-', click: web('zoom-out') }, sep(),
    { label: BAR_ITEM, type: 'checkbox', checked: false, click: () => d.bookmark('bar') },
    { label: msg('Always Show Full URLs'), type: 'checkbox', checked: d.flags.showFullUrls, click: () => d.nav('pref:full-urls') }, sep(),
    { label: msg('Developer'), submenu: [
      lit('View Source', web('source'), 'CmdOrCtrl+Alt+U'), lit('JavaScript Console', web('console'), 'CmdOrCtrl+Alt+J'), lit('Inspect Elements', web('inspect-pick')),
      { type: 'separator', id: `${ID.devOnly}.sep` }, { id: ID.devOnly, label: msg('Reload Tabs Window'), click: d.devReload }, { id: `${ID.devOnly}.tools`, label: msg('Toggle Tabs Developer Tools'), click: d.devTools },
    ] },
    cmd('dev', 'Dev mode'), sep(),
    { id: ID.fullscreen, role: 'togglefullscreen', label: msg('Enter Full Screen'), accelerator: 'Ctrl+Command+F' },
  ] }

  const bots: MenuItemConstructorOptions[] = Array.from({ length: 9 }, (_, i) => cmd(`agent:${i + 1}`, `Bot ${i + 1}`))
  const sections: MenuItemConstructorOptions[] = Array.from({ length: SECTION_COUNT }, (_, i) => cmd(`section:${i + 1}`, SECTION_NAMES[i] ?? `Section ${i + 1}`))
  const go: MenuItemConstructorOptions = { label: msg('Go'), submenu: [
    ...GO.slice(0, 3).map(([id, l]) => cmd(id, l)), { label: msg('Sections'), submenu: sections }, sep(),
    { label: msg('Bots'), submenu: bots }, ...GO.slice(5, 7).map(([id, l]) => cmd(id, l)), cmd('approval', 'Next Approval'), cmd('composer', 'Focus Message Box'), sep(),
    ...GO.slice(7).map(([id, l]) => cmd(id, l)), { label: msg('Coding Actions'), submenu: CODING.map(([id, l]) => cmd(id, l)) },
  ] }

  const tabMenu: MenuItemConstructorOptions = { label: msg('Tab'), submenu: [
    tab('New Tab', 'new', 'CmdOrCtrl+T'), tab('New Tab to the Right', 'new-right'), tab('Reopen Closed Tab', 'reopen', 'CmdOrCtrl+Shift+T'), sep(),
    tab('Duplicate Tab', 'duplicate'), tab('Pin Tab', 'pin'), tab('Mute Site', 'mute'), tab('Reload Tab', 'reload'), tab('Hard Reload Tab', 'hard-reload'), sep(),
    tab('Select Next Tab', 'next', 'CmdOrCtrl+Shift+]'), tab('Select Previous Tab', 'prev', 'CmdOrCtrl+Shift+['), tab('Move Tab Left', 'move-left', 'Ctrl+Shift+PageUp'), tab('Move Tab Right', 'move-right', 'Ctrl+Shift+PageDown'), sep(),
    tab('Close Tab', 'close'), tab('Close Other Tabs', 'close-others'), tab('Close Tabs to the Right', 'close-right'), sep(),
    tab('Clear Cookies for This Site', 'clear-cookies'), tab('Clear Cache', 'clear-cache'), sep(),
    lit('Home', () => d.web('home'), 'CmdOrCtrl+Shift+H'),
  ] }
  const history: MenuItemConstructorOptions = { label: msg('History'), submenu: [
    { id: ID.back, label: msg('Back'), accelerator: 'CmdOrCtrl+[', registerAccelerator: false, click: web('back') }, { id: ID.forward, label: msg('Forward'), accelerator: 'CmdOrCtrl+]', registerAccelerator: false, click: web('forward') }, sep(),
    cmd('history', 'Show Full History', { click: () => d.nav('history:open') }), lit('Downloads', () => d.nav('downloads:open'), 'CmdOrCtrl+Shift+J'),
  ] }
  const bookmarks: MenuItemConstructorOptions = { label: msg('Bookmarks'), submenu: bookmarksSubmenu([], false, d.bookmark) as MenuItemConstructorOptions[] }
  const windowMenu: MenuItemConstructorOptions = { role: 'window', label: msg('Window'), submenu: [
    { role: 'minimize' }, { role: 'zoom' }, sep(), lit('Task Manager', () => d.nav('taskmanager:open')), lit('Waiting for You', () => d.nav('waiting:open')), lit('Downloads', () => d.nav('downloads:open')), sep(), { role: 'front', label: msg('Bring All to Front') },
  ] }
  const help: MenuItemConstructorOptions = { role: 'help', label: msg('Help'), submenu: [
    lit('Tabs Help', d.openHelp), lit('Keyboard Shortcuts', () => d.nav('settings:shortcuts')), sep(), lit('Check for Updates…', d.updatesNow), lit('Report an Issue…', d.reportIssue), lit('Reveal Logs', d.revealLogs),
  ] }
  return [...(d.mac ? [app] : []), file, edit, view, history, bookmarks, go, tabMenu, windowMenu, help]
}
