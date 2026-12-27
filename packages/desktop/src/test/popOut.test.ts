import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PopOutButton } from '../renderer/src/components/PopOutButton'
import { DocCard } from '../renderer/src/plugins/docs/DocCard'
import { canPopOut, isAppPop, popAgent, parsePopHash, parsePopItem, popHash, popKey, popOut, popRefetch } from '../renderer/src/lib/popout'
import { clampBounds, POP_MIN, savedBounds, withBounds } from '../main/popoutLogic'

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const item = { type: 'doc', id: 'abc-1', title: 'Plan' } as const

test('pop-out is offered for documents, canvases, files, attachments and ui only', () => {
  for (const t of ['canvas', 'doc', 'file', 'attachment', 'ui']) assert.equal(canPopOut(t), true)
  for (const t of ['meeting', 'code', '']) assert.equal(canPopOut(t), false)
  assert.equal(renderToStaticMarkup(createElement(PopOutButton, { item: { type: 'meeting', id: 'm', title: 'x' } })), '')
})

test('doc card actions row carries a plain Pop out button', () => {
  const html = renderToStaticMarkup(createElement(DocCard, { name: 'Plan', label: 'Doc', icon: 'file', thumb: null, onOpen() {}, actions: createElement(PopOutButton, { item }) }))
  assert.match(html, /<button type="button" class="ui-btn ghost sm"><span class="ui-btn-label">Pop out<\/span><\/button>/)
})

test('every surface wires Pop out: cards, library menu and tiles, and every viewer through the one shell header', () => {
  const r = (p: string) => src(`renderer/src/${p}`)
  assert.match(r('plugins/canvas/CanvasCard.tsx'), /<PopOutButton /)
  assert.match(r('components/entries/EntryView.tsx'), /<FileMenu [^>]*\n?[^]*hide=\{history \? \[\] : \['open'\]\}/) // file cards: Pop out lives in the ⋯ menu
  assert.match(r('components/viewer/ViewerHeader.tsx'), /aria-label=\{t\('Pop out'\)\}/)
  for (const f of ['plugins/docs/DocCanvasView.tsx', 'plugins/docs/FileViewer.tsx', 'plugins/genui/UiView.tsx']) assert.match(r(f), /<ViewerHeader /, f)
  assert.match(r('components/FileMenu.tsx'), /label: t\('Pop out'\)/) // Library, Files and Bot Files tiles get it from the right-click / ⋯ menu
})

test('popOut: desktop bridge opens a window; without it the caller falls back to fullscreen in place', async () => {
  const calls: unknown[] = []
  const g = globalThis as unknown as { window?: unknown }
  g.window = { desktop: { popOut: async (i: unknown) => { calls.push(i) } } }
  try {
    assert.equal(popOut(item), true)
    assert.deepEqual(calls, [item])
    assert.equal(popOut({ type: 'meeting', id: 'm', title: 'x' }), false)
    g.window = {}
    assert.equal(popOut(item), false)
  } finally { delete g.window }
  // a rejected pop-out (main said no) falls back to fullscreen in place instead of doing nothing
  let failed = 0
  g.window = { desktop: { popOut: async () => { throw new Error('Invalid item') } } }
  const quiet = console.error; console.error = () => {}
  try { assert.equal(popOut(item, () => failed++), true); await new Promise((r) => setTimeout(r, 5)); assert.equal(failed, 1) } finally { console.error = quiet; delete g.window }
  assert.match(src('renderer/src/components/PopOutButton.tsx'), /FullView[\s\S]*<Viewer item=\{item\} noPopOut/)
})

test('item validation: type allowlist, short safe ids, bounded strings', () => {
  assert.deepEqual(parsePopItem({ ...item, version: 3, kind: 'md', extra: 1 }), { ...item, version: 3, kind: 'md' })
  for (const bad of [null, 'x', { type: 'code', id: 'a' }, { type: 'doc', id: '../etc' }, { type: 'doc', id: 'a/b' }, { type: 'doc', id: 'a'.repeat(200) }, { type: 'doc' }, { type: 'doc', id: 'a b' }]) assert.equal(parsePopItem(bad), null)
  assert.equal(parsePopItem({ ...item, title: 'x'.repeat(500) })!.title.length, 200)
})

test('hash round-trips and one window per type:id', () => {
  const i = { type: 'canvas' as const, id: 'c_9.x', title: 'A & B?', kind: 'html' }
  assert.deepEqual(parsePopHash(popHash(i)), i)
  assert.equal(parsePopHash('#/quick'), null)
  assert.equal(parsePopHash('#/pop/code/x'), null)
  assert.equal(popKey(i), 'canvas:c_9.x')
  assert.notEqual(popKey(i), popKey({ ...i, type: 'file' }))
})

test('live updates: only writes to the pop-out own item trigger a refetch', () => {
  const own = { channel: 'canvas', data: { type: 'updated', id: 'abc-1', version: 4 } }
  assert.deepEqual(popRefetch(own, item), { type: 'updated', id: 'abc-1', version: 4 })
  assert.deepEqual(popRefetch({ channel: 'canvas', data: { type: 'deleted', id: 'abc-1' } }, item), { type: 'deleted', id: 'abc-1' })
  assert.equal(popRefetch({ channel: 'canvas', data: { type: 'updated', id: 'other', version: 4 } }, item), null)
  assert.equal(popRefetch({ channel: 'entry', data: { id: 'abc-1' } }, item), null)
  assert.equal(popRefetch({ channel: 'canvas', data: { type: 'updated', id: 'abc-1' } }, item), null)
  const root = src('renderer/src/components/PopOut.tsx')
  assert.match(root, /useEvents\(/)
  assert.match(root, /PopOutProvider subscribeCanvas/) // DocCanvasView / FileViewer subscribe through the context
  assert.match(src('renderer/src/main.tsx'), /parsePopHash\(location\.hash\)/)
})

const display = { x: 0, y: 25, width: 1440, height: 875 }
const second = { x: 1440, y: 0, width: 1920, height: 1080 }

test('bounds: saved per item with a last-used fallback, restored, clamped onto a visible display', () => {
  const a = { x: 100, y: 100, width: 800, height: 600 }
  const b = { x: 300, y: 200, width: 700, height: 500 }
  let file: Record<string, unknown> = withBounds({}, 'doc:a', a)
  file = withBounds(file, 'doc:b', b)
  assert.deepEqual(savedBounds(file, 'doc:a'), a)
  assert.deepEqual(savedBounds(file, 'doc:b'), b)
  assert.deepEqual(savedBounds(file, 'doc:new'), b) // fallback: last used
  assert.equal(savedBounds({}, 'doc:a'), null)
  assert.equal(savedBounds({ 'doc:a': { x: 'no' } }, 'doc:a'), null)
  assert.deepEqual(clampBounds(a, [display]), a)
  // off-screen (display unplugged) -> pulled back in
  assert.deepEqual(clampBounds({ x: 5000, y: -400, width: 800, height: 600 }, [display]), { x: 640, y: 25, width: 800, height: 600 })
  // bigger than the screen -> shrinks; tiny -> minimum
  assert.deepEqual(clampBounds({ x: 0, y: 0, width: 4000, height: 3000 }, [display]), { x: 0, y: 25, width: 1440, height: 875 })
  const t = clampBounds({ x: 10, y: 50, width: 10, height: 10 }, [display])
  assert.equal(t.width, POP_MIN.width); assert.equal(t.height, POP_MIN.height)
  // stays on the second display it was on
  assert.deepEqual(clampBounds({ x: 1500, y: 100, width: 800, height: 600 }, [display, second]), { x: 1500, y: 100, width: 800, height: 600 })
  // no saved bounds -> centered default
  assert.deepEqual(clampBounds(null, [display]), { x: 240, y: 103, width: 960, height: 720 })
})

test('bounds file keeps at most 50 items', () => {
  let f: Record<string, unknown> = {}
  for (let i = 0; i < 60; i++) f = withBounds(f, `doc:${i}`, { x: i, y: 0, width: 500, height: 400 })
  assert.equal(Object.keys(f).filter((k) => k !== '_last').length, 50)
  assert.ok(savedBounds(f, 'doc:59') && !('doc:0' in f))
})

test('main process: same sandbox as the main window, no parent, no mic, bounds persisted atomically', () => {
  const p = src('main/popout.ts')
  assert.match(p, /baseWindowOptions\(\) : viewerWindowOptions\(\)/) // both carry webPreferences() (main/window.ts): same sandbox
  assert.match(src('main/window.ts'), /webPreferences: \{ \.\.\.webPreferences\(\)[^}]*\}|webPreferences: webPreferences\(\)/)
  assert.match(p, /secureWindow\(w, popHash\(item\), app\)/)
  assert.doesNotMatch(p, /\bparent:|modal:|partition|session\./)
  assert.match(p, /readJsonObject/); assert.match(p, /writeFileAtomic/); assert.match(p, /clampBounds\(/)
  assert.match(p, /w\.on\('move'/); assert.match(p, /w\.on\('resize'/); assert.match(p, /w\.on\('close'/)
  assert.match(src('main/window.ts'), /export function secureWindow\(win: BrowserWindow, hash = '', mic = true\)/) // existing windows keep the mic
  assert.match(src('main/window.ts'), /if \(mic\) micWindows\.add/)
  assert.match(p, /wins\.get\(key\)[\s\S]*have\.focus\(\)/) // re-pop focuses
})

test('re-dock: closes the pop-out, then the main window is shown and told to open the item', () => {
  const p = src('main/popout.ts')
  assert.ok(p.indexOf('w.close()') < p.indexOf('deps.onDock(item)'))
  const ipc = src('main/ipc.ts')
  assert.match(ipc, /handle\('desktop:dock', \(item\) => \{ if \(!deps\.popouts\.dock\(item\)\)/)
  assert.match(ipc, /handle\('desktop:popOut'/)
  assert.match(ipc, /POPOUT_CHANNELS = new Set\(\[[^\]]*'desktop:dock'/)
  assert.doesNotMatch(/POPOUT_CHANNELS = new Set\(\[[^\]]*\]/.exec(ipc)![0], /touchid|setRemoteServer|pickFolder/)
  const idx = src('main/index.ts')
  assert.match(idx, /function dock\(item: unknown\) \{\s*showMain\(\)/)
  assert.match(idx, /wc\.send\('desktop:dock', item\)/)
  assert.match(src('preload/index.ts'), /onDock: \(cb\) => sub\('desktop:dock'/)
  assert.match(src('renderer/src/context.tsx'), /window\.desktop\.onDock\?\.\(\(item\) => \(isAppPop\(item\) \? openApp\(item\) : besideRef\.current\(item as PanelItem\)\)\)/)
  assert.match(src('renderer/src/components/PopOut.tsx'), />\{t\('Dock'\)\}<\/Button>/)
})

test('pop-out channel set covers every desktop method the viewer tree calls and no privileged ones', async () => {
  const { readdirSync } = await import('node:fs')
  const R = 'renderer/src/'
  const files = [...['plugins/docs', 'plugins/deck', 'plugins/genui'].flatMap((d) => readdirSync(new URL(`../${R}${d}`, import.meta.url), { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => `${R}${d}/${f}`)),
    ...['components/Viewer.tsx', 'components/FileMenu.tsx', 'components/Markdown.tsx', 'components/linkMenu.tsx', 'components/MdEmbed.tsx', 'lib/exportMd.tsx', 'lib/delivered.ts'].map((f) => R + f)]
  const used = new Set<string>()
  for (const f of files) for (const m of src(f).matchAll(/window\.desktop\??\.(\w+)/g)) used.add(m[1])
  for (const m of ['exportDoc', 'saveDelivered', 'revealDelivered', 'revealPath', 'canvasPage', 'openExternal']) assert.ok(used.has(m), `scan should see ${m}`)
  const set = /POPOUT_CHANNELS = new Set\(\[([^\]]*)\]/.exec(src('main/ipc.ts'))![1]
  for (const m of used) assert.ok(set.includes(`'desktop:${m}'`), `${m} missing from POPOUT_CHANNELS`)
  assert.doesNotMatch(set, /touchid|permission|remote|tailscale|stopAll|resume|plugin|voice|mic|pair|oauth/i)
})

test('chat, session and tab windows: the Bot rides in `kind`, a session or tab without one is refused, meetings stay out', () => {
  const chat = parsePopItem({ type: 'chat', id: 'bot-1', title: 'Ada' })!
  assert.equal(isAppPop(chat), true)
  assert.equal(popAgent(chat as never), 'bot-1')
  const code = parsePopItem({ type: 'code', id: 'sess-9', kind: 'bot-1', title: 'Fix' })!
  assert.equal(popAgent(code as never), 'bot-1')
  assert.deepEqual(parsePopHash(popHash(code)), code)
  assert.equal(popKey(code), 'code:sess-9')
  assert.equal(parsePopItem({ type: 'web', id: 'r1', title: 'x' }), null)
  assert.equal(parsePopItem({ type: 'meeting', id: 'm', kind: 'b' }), null)
  assert.equal(isAppPop({ type: 'doc' }), false)
})

test('pop-out windows share the main window chrome and colours (NM-021)', () => {
  const pop = src('main/popout.ts'), win = src('main/window.ts')
  assert.match(pop, /isAppPop\(item\)/)
  assert.match(pop, /\.\.\.\(app \? baseWindowOptions\(\) : viewerWindowOptions\(\)\)/, 'a chat, session or tab window wears the main chrome; a viewer the system title bar')
  assert.match(pop, /followLook\(w, app\)/)
  assert.match(win, /export const viewerWindowOptions = .*titleBarStyle: 'default'.*backgroundColor: windowBg\(\)|backgroundColor: windowBg\(\), show: false, titleBarStyle: 'default'/)
  assert.match(win, /\.\.\.darwinFrame\(process\.platform, release\(\)\)/, 'the frame is in the shared options')
  for (const f of ['main/popups.ts', 'main/snapShot.ts', 'main/pageDialogs.ts', 'main/permHelper.ts']) assert.match(src(f), /windowBg\(\)/, f)
  assert.match(src('main/startupWindow.ts'), /vibrancy: 'hud', visualEffectState: 'active', roundedCorners: true, hasShadow: true/)
  for (const f of ['main/popups.ts', 'main/snapShot.ts', 'main/popout.ts', 'main/window.ts', 'main/startupWindow.ts', 'main/permHelper.ts', 'main/pageDialogs.ts']) assert.doesNotMatch(src(f), /backgroundColor:\s*'#fff/i, `${f}: no hard-coded white window`)
  assert.doesNotMatch(src('main/popups.ts') + src('main/permHelper.ts') + src('main/pageDialogs.ts'), /Segoe UI|-apple-system/, 'helper pages use system-ui')
})
