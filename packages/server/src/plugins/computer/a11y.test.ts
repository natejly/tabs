import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ExecArgvOpts } from '../../slots.js'
import { a11yArgs, a11yEntry, atArgs, forgetA11y, helperCall, lookNumber, mergeLook, nativeLook, parseSnapshot, renderNode, staleLabel, type A11yWindow } from './a11y.js'
import { createDockerBox, DISPLAY_BOX_IMAGE, type DockerFn } from './docker.js'
import { factsFromNode, kindOf, nativeClickKind, nativePasswordGuard, rank, stricter } from './password.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const dir = path.join(here, '../../../docker/box-display')
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8')

const nd = (o: Record<string, unknown> = {}) => ({ id: '0/0.1', role: 'push button', name: 'OK', value: '', states: ['focusable'], rect: [10, 10, 80, 30], actions: ['click'], ...o })
const win = (o: Record<string, unknown> = {}) => ({ id: '0/0', app: 'pcmanfm', title: 'Files', active: true, a11y: true, rect: [0, 0, 1280, 756], nodes: [nd()], ...o })
const snap = (windows: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ v: 1, windows, truncated: false, ...extra })

test('parseSnapshot: a valid snapshot keeps its windows, nodes and user', () => {
  const p = parseSnapshot(snap([win()]), 'bot')!
  assert.equal(p.windows.length, 1)
  assert.equal(p.windows[0].user, 'bot')
  assert.deepEqual(p.windows[0].nodes[0], { id: '0/0.1', role: 'push button', name: 'OK', value: '', states: ['focusable'], rect: [10, 10, 80, 30], actions: ['click'] })
})

test('parseSnapshot: malformed nodes are dropped, not the whole look; noise around the JSON is ignored', () => {
  const bad = [nd({ id: 'bad id;' }), nd({ role: 'Push; Button' }), nd({ rect: [1, 2, 3] }), nd({ rect: [1, 2, 0, 5] }), nd({ rect: [1.5, 2, 3, 4] }), null, 'x', nd({ id: '0/0.2', name: 'Keep' })]
  const p = parseSnapshot(`warning: x\n${snap([win({ nodes: bad })])}\n`, 'bot')!
  assert.deepEqual(p.windows[0].nodes.map((n) => n.name), ['Keep'])
  for (const junk of ['', 'not json', '{}', '{"v":2,"windows":[]}', '{"v":1}', '{"v":1,"windows":{}}', '{"v":1,"windows":[']) assert.equal(parseSnapshot(junk, 'bot'), undefined, junk)
  assert.deepEqual(parseSnapshot(snap([{ id: 'bad id', nodes: [] }, 7]), 'bot')!.windows, [])
})

test('parseSnapshot: caps are applied again on this side (800 nodes, 200-char names, 400-char values, known states only)', () => {
  const many = Array.from({ length: 900 }, (_, i) => nd({ id: `0/0.${i}`, name: 'n'.repeat(500), value: 'v'.repeat(900), states: ['focused', 'rooted', 'checked'] }))
  const p = parseSnapshot(snap([win({ nodes: many })]), 'bot')!
  assert.equal(p.windows[0].nodes.length, 800)
  assert.equal(p.truncated, true)
  assert.equal(p.windows[0].nodes[0].name.length, 200)
  assert.equal(p.windows[0].nodes[0].value.length, 400)
  assert.deepEqual(p.windows[0].nodes[0].states, ['focused', 'checked'])
  assert.equal(parseSnapshot(snap(Array.from({ length: 60 }, (_, i) => win({ id: `${i}/0`, nodes: [] }))), 'bot')!.windows.length, 40)
})

test('a password node never shows its value: not in the parsed node, the line, or the look', () => {
  const secret = 'hunter2-very-secret'
  const p = parseSnapshot(snap([win({ nodes: [nd({ id: '0/0.2', role: 'password text', name: 'Password', value: secret, states: ['password', 'editable'] }), nd({ id: '0/0.3', role: 'password text', name: 'PIN', value: secret, states: ['editable'] })] })]), 'bot')!
  for (const n of p.windows[0].nodes) { assert.equal(n.value, ''); assert.ok(n.states.includes('password')) }
  assert.ok(!JSON.stringify(p).includes(secret))
  const text = mergeLook('pw', p.windows, { first: 1, hasPageMap: false })
  assert.ok(!text.includes(secret))
  assert.match(text, /\[1\] password text "Password" \{password,editable\}/)
  // even a hostile renderer input cannot print it
  assert.ok(!renderNode(1, { ...p.windows[0].nodes[0], value: secret }).includes(secret))
  forgetA11y('pw')
})

test('names and values pass the secret redaction before they reach the model', () => {
  const token = `sk-${'a1B2c3D4e5'.repeat(4)}`
  const p = parseSnapshot(snap([win({ nodes: [nd({ role: 'text', name: `key ${token}`, value: token, states: ['editable'] })] })]), 'bot')!
  const text = mergeLook('red', p.windows, { first: 1, hasPageMap: false })
  assert.ok(!text.includes(token), text)
  forgetA11y('red')
})

test('mergeLook: numbers continue after the page map, the focused window comes first, and each look has its own number', () => {
  const a = win({ id: '0/0', title: 'Background', active: false, nodes: [nd({ id: '0/0.1', name: 'Bg' })] }) as unknown as A11yWindow
  const b = win({ id: '1/0', title: 'Files', active: true, nodes: [nd({ id: '1/0.1', name: 'Open' }), nd({ id: '1/0.2', name: 'Save' })] }) as unknown as A11yWindow
  const t1 = mergeLook('m', [{ ...a, user: 'bot' }, { ...b, user: 'bot' }], { first: 6, hasPageMap: true })
  assert.equal(t1, 'Look #1\nWindow "Files" (focused):\n[6] push button "Open"\n[7] push button "Save"\nWindow "Background":\n[8] push button "Bg"')
  assert.equal(a11yEntry('m', 6)?.id, '1/0.1')
  assert.equal(a11yEntry('m', 8)?.name, 'Bg')
  const t2 = mergeLook('m', [{ ...b, user: 'bot' }], { first: 1, hasPageMap: false })
  assert.match(t2, /^Look #2\n/)
  assert.equal(lookNumber('m'), 2)
  assert.equal(a11yEntry('m', 8), undefined, 'a new look replaces the numbers')
  assert.equal(a11yEntry('m', 1)?.name, 'Open')
  forgetA11y('m')
})

test('mergeLook: with a page map the browser windows are left out; without one a focused window with no tree is said to be not seen', () => {
  const chrome = { ...(win({ title: 'Page', app: 'Chromium' }) as unknown as A11yWindow), user: 'screen' as const }
  assert.doesNotMatch(mergeLook('c1', [chrome], { first: 3, hasPageMap: true }), /Page/)
  const none = mergeLook('c2', [], { first: 1, hasPageMap: false, activeTitle: 'Terminal' })
  assert.match(none, /Window "Terminal" \(focused\): .*not seen/)
  assert.equal(mergeLook('c3', [], { first: 1, hasPageMap: false }), '')
  assert.match(mergeLook('c4', [], { first: 1, hasPageMap: false, noTree: true }), /no accessibility tree on this computer/)
  for (const k of ['c1', 'c2', 'c3', 'c4']) forgetA11y(k)
})

test('staleLabel: the Element [n] is now X, not Y message; a matching or missing label passes', () => {
  assert.equal(staleLabel(4, 'Save', 'Save'), undefined)
  assert.equal(staleLabel(4, 'Save as…', 'save'), undefined)
  assert.equal(staleLabel(4, 'Save', undefined), undefined)
  assert.equal(staleLabel(4, undefined, 'x'), undefined)
  assert.equal(staleLabel(4, 'Delete', 'Save'), 'Element [4] is now "Delete", not "Save". Take a new look.')
  assert.match(staleLabel(4, '', 'Save')!, /is now "\(no name\)"/)
})

test('a11yArgs: only whitelisted verbs, valid ids and roles; role and name are --flag=VALUE, so a value starting with -- is data', () => {
  assert.deepEqual(a11yArgs('press', { id: '0/2.0.1', role: 'push button', name: '--help' }), ['box-a11y', 'act', '--verb=press', '--id=0/2.0.1', '--role=push button', '--name=--help'])
  for (const v of ['click', 'exec', 'Press', '', 'press;id']) assert.throws(() => a11yArgs(v, { id: '0/0', role: 'text', name: '' }), /not an accessibility action/, v)
  for (const id of ['', 'a b', ';id', '$(id)', 'x'.repeat(201), '--id=1', 'a\nb']) assert.throws(() => a11yArgs('press', { id, role: 'text', name: '' }), /id is not valid|not valid/, id)
  for (const role of ['', 'Push Button', 'x;y', '--role', 'a'.repeat(61)]) assert.throws(() => a11yArgs('press', { id: '0/0', role, name: '' }), /role is not valid/, role)
  assert.throws(() => a11yArgs('press', { id: '0/0', role: 'text', name: 'a'.repeat(201) }), /name is not valid/)
  assert.throws(() => a11yArgs('press', { id: '0/0', role: 'text', name: 'a\0b' }), /name is not valid/)
  assert.deepEqual(atArgs(5, 6), ['box-a11y', 'at', '5', '6'])
  for (const [x, y] of [[1.5, 2], [-1, 2], [1280, 2], [2, 800], ['1', 2], [NaN, 1]] as unknown[][]) assert.throws(() => atArgs(x, y), /whole number/)
})

/** A fake sandbox: execArgv answers by the user it was asked as. */
function fakeSb(answer: (argv: string[], o?: ExecArgvOpts) => { output: string; exitCode: number | null }, isolated = true) {
  const calls: { argv: string[]; o?: ExecArgvOpts }[] = []
  return { calls, sb: { isolated: async () => isolated, execArgv: async (_id: string, argv: string[], o?: ExecArgvOpts) => (calls.push({ argv, o }), answer(argv, o)) } as never }
}

test('nativeLook: both buses are asked, as the screen user and as the Bot, and merged', async () => {
  const f = fakeSb((_a, o) => ({ output: o?.as === 'screen' ? snap([win({ id: '0/0', title: 'Page', active: false })]) : snap([win({ id: '1/0', title: 'Files' })]), exitCode: 0 }))
  const text = await nativeLook(f.sb, 'n1', { first: 1, hasPageMap: false })
  assert.deepEqual(f.calls.map((c) => [c.argv.join(' '), c.o?.as]).sort(), [['box-a11y snapshot', 'bot'], ['box-a11y snapshot', 'screen']])
  assert.match(text, /Window "Files" \(focused\):/)
  assert.match(text, /Window "Page":/)
  forgetA11y('n1')
})

test('nativeLook: an image without the helper, or a box without the user split, gets "no accessibility", and the helper is not asked again', async () => {
  const old = fakeSb(() => ({ output: 'exec: "box-a11y": executable file not found in $PATH', exitCode: 127 }))
  assert.match(await nativeLook(old.sb, 'n2', { first: 1, hasPageMap: false }), /no accessibility tree on this computer/)
  const n = old.calls.length
  assert.match(await nativeLook(old.sb, 'n2', { first: 1, hasPageMap: false }), /no accessibility tree/)
  assert.equal(old.calls.length, n)
  const flat = fakeSb(() => ({ output: snap([win()]), exitCode: 0 }), false)
  assert.match(await nativeLook(flat.sb, 'n3', { first: 1, hasPageMap: false }), /no accessibility tree/)
  assert.equal(flat.calls.length, 0)
  const garbage = fakeSb(() => ({ output: 'oops', exitCode: 1 }))
  assert.equal(await nativeLook(garbage.sb, 'n4', { first: 1, hasPageMap: false }), '') // degrades without an error
  for (const k of ['n2', 'n3', 'n4']) forgetA11y(k)
})

test('helperCall: set_text text goes on stdin only, never in argv', async () => {
  const f = fakeSb(() => ({ output: '{"ok":true}', exitCode: 0 }))
  const text = '$(touch /tmp/x) --verb=press'
  const r = await helperCall(f.sb, 'h', 'bot', a11yArgs('set_text', { id: '0/0.1', role: 'text', name: 'Name' }), { input: text })
  assert.equal(r.kind, 'ok')
  assert.equal(f.calls[0].o?.input, text)
  assert.ok(f.calls[0].argv.every((a) => !a.includes('touch')))
})

// ---- password.ts: facts from nodes, stricter wins, native probes ----

const fact = (o: Partial<{ role: string; name: string; states: string[]; actions: string[] }>) => factsFromNode({ role: 'push button', name: '', states: [], actions: ['click'], ...o })

test('factsFromNode and kindOf: login, payment, send, password and unnamed controls are classified from the tree', () => {
  assert.equal(kindOf(fact({ name: 'Log in' }), 'click'), 'login')
  assert.equal(kindOf(fact({ name: 'Sign in' }), 'click'), 'login')
  assert.equal(kindOf(fact({ name: 'Pay now' }), 'click'), 'payment')
  assert.equal(kindOf(fact({ name: 'Place order' }), 'click'), 'payment')
  assert.equal(kindOf(fact({ name: 'Send' }), 'click'), 'send')
  assert.equal(kindOf(fact({ name: 'Cancel' }), 'click'), undefined)
  assert.equal(kindOf(fact({ name: '' }), 'click'), 'send', 'an unlabelled button fails closed')
  assert.equal(kindOf(fact({ role: 'icon', name: '', actions: ['activate'] }), 'click'), 'send', 'an unlabelled pressable control fails closed')
  assert.equal(kindOf(fact({ role: 'label', name: '', actions: [] }), 'click'), undefined, 'text that does nothing is fine')
  assert.equal(kindOf(fact({ role: 'password text', name: 'Secret', states: ['password', 'editable'], actions: [] }), 'click'), 'login')
  assert.equal(kindOf(fact({ role: 'text', name: 'Message', states: ['editable'], actions: [] }), 'enter'), 'send')
  assert.equal(factsFromNode({ role: 'password text', name: '', states: [], actions: [] }).type, 'password')
})

test('rank and stricter: the stricter verdict wins', () => {
  assert.deepEqual([rank('login'), rank('payment'), rank('send'), rank(undefined)], [3, 2, 1, 0])
  assert.equal(stricter(undefined, 'send'), 'send')
  assert.equal(stricter('payment', 'send'), 'payment')
  assert.equal(stricter('send', 'login'), 'login')
  assert.equal(stricter('login', undefined), 'login')
})

const withWindows = (id: string, w: Partial<A11yWindow> & { nodes?: unknown[] } = {}) => {
  mergeLook(id, [{ ...(win() as unknown as A11yWindow), user: 'bot', ...w } as A11yWindow], { first: 1, hasPageMap: false })
}

test('nativeClickKind: a numbered element is judged from the tree of its look', async () => {
  withWindows('k1', { nodes: [nd({ name: 'Log in' }), nd({ id: '0/0.2', name: 'Cancel' }), nd({ id: '0/0.3', name: '' })] as never })
  const f = fakeSb(() => { throw new Error('never asked') })
  assert.equal(await nativeClickKind(f.sb, 'k1', { action: 'press_element', element: 1 }), 'login')
  assert.equal(await nativeClickKind(f.sb, 'k1', { action: 'press_element', element: 2 }), undefined)
  assert.equal(await nativeClickKind(f.sb, 'k1', { action: 'press_element', element: 3 }), 'send')
  assert.equal(f.calls.length, 0)
  forgetA11y('k1')
})

test('nativeClickKind: a coordinate inside a window with a tree asks the box; no answer fails closed; a window with no tree is not seen', async () => {
  withWindows('k2')
  const node = (name: string) => ({ output: JSON.stringify({ a11y: true, node: { role: 'push button', name, states: [], actions: ['click'] } }), exitCode: 0 })
  const pay = fakeSb(() => node('Pay now'))
  assert.equal(await nativeClickKind(pay.sb, 'k2', { action: 'left_click', coordinate: [20, 20] }), 'payment')
  assert.deepEqual(pay.calls[0].argv, ['box-a11y', 'at', '20', '20'])
  assert.equal(pay.calls[0].o?.as, 'bot')
  for (const bad of [{ output: 'boom', exitCode: 1 }, { output: '', exitCode: null }, { output: '{"a11y":false}', exitCode: 0 }, { output: 'exec: "box-a11y": executable file not found', exitCode: 127 }]) {
    assert.equal(await nativeClickKind(fakeSb(() => bad).sb, 'k2', { action: 'left_click', coordinate: [20, 20] }), 'send', JSON.stringify(bad))
  }
  assert.equal(await nativeClickKind(fakeSb(() => ({ output: '{"a11y":true,"node":null}', exitCode: 0 })).sb, 'k2', { action: 'left_click', coordinate: [20, 20] }), undefined, 'empty space')
  // outside every known window the box is asked anyway (BC4-5); only a known window with no tree is skipped
  const quiet = fakeSb(() => { throw new Error('never asked') })
  assert.equal(await nativeClickKind(quiet.sb, 'k2', { action: 'left_click', coordinate: [1279, 790] }), 'send')
  assert.deepEqual(quiet.calls.map((c) => c.o?.as), ['bot']) // the first failure answers send
  quiet.calls.length = 0
  withWindows('k3', { a11y: false, nodes: [] })
  assert.equal(await nativeClickKind(quiet.sb, 'k3', { action: 'left_click', coordinate: [20, 20] }), undefined)
  assert.equal(quiet.calls.length, 0)
  forgetA11y('k2'); forgetA11y('k3')
})

test('nativePasswordGuard: a focused password field is "password"; a box that cannot answer is "unknown"; an old image is "clear"', async () => {
  const focused = (node: unknown) => fakeSb(() => ({ output: JSON.stringify({ a11y: true, node }), exitCode: 0 }))
  assert.equal(await nativePasswordGuard(focused({ role: 'password text', name: 'Password', states: ['password', 'focused'], actions: [] }).sb, 'g'), 'password')
  assert.equal(await nativePasswordGuard(focused({ role: 'password text', name: '', states: [], actions: [] }).sb, 'g'), 'password')
  assert.equal(await nativePasswordGuard(focused({ role: 'text', name: 'Name', states: ['editable'], actions: [] }).sb, 'g'), 'clear')
  assert.equal(await nativePasswordGuard(focused(null).sb, 'g'), 'clear')
  assert.equal(await nativePasswordGuard(fakeSb(() => ({ output: 'boom', exitCode: 1 })).sb, 'g'), 'unknown')
  assert.equal(await nativePasswordGuard(fakeSb(() => ({ output: '', exitCode: null })).sb, 'g'), 'unknown')
  assert.equal(await nativePasswordGuard(fakeSb(() => ({ output: 'executable file not found', exitCode: 127 })).sb, 'g'), 'clear')
  assert.equal(await nativePasswordGuard({} as never, 'g'), 'clear')
})

// ---- the box side: argv shape, policy, image ----

test('the helper runs as `box` for the Bot and as `chrome` for the screen: exec -u <user> <box> env DISPLAY=:1 ... box-a11y, text on -i only', async () => {
  const calls: string[][] = []
  const opts: (Parameters<DockerFn>[1])[] = []
  let exists = false
  const docker: DockerFn = async (args, o) => {
    calls.push(args); opts.push(o)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'run') exists = true
    if (args[0] === 'exec' && args.includes('sh') && args.includes('-c')) return { ...ok, stdout: 'isolated', combined: 'isolated' }
    return ok
  }
  const box = createDockerBox('img', { lazyStart: true, docker })
  const last = () => calls.filter((c) => c[0] === 'exec').at(-1)!
  await box.execArgv!('a1', ['box-a11y', 'snapshot'], { as: 'bot' })
  assert.deepEqual(last().slice(0, 5), ['exec', '-u', 'box', 'boathouse-box-a1', 'env'])
  assert.deepEqual(last().slice(-2), ['box-a11y', 'snapshot'])
  await box.execArgv!('a1', ['box-a11y', 'snapshot'], { as: 'screen' })
  assert.deepEqual(last().slice(0, 4), ['exec', '-u', 'chrome', 'boathouse-box-a1'])
  assert.ok(last().includes('DISPLAY=:1'))
  await box.execArgv!('a1', a11yArgs('set_text', { id: '0/0.1', role: 'text', name: 'Name' }), { as: 'bot', input: 'SECRET TEXT' })
  assert.equal(last()[1], '-i')
  assert.ok(!last().some((a) => a.includes('SECRET')))
  assert.equal(opts.at(-1)?.input, 'SECRET TEXT')
})

test('the browser policy blocks chrome://password-manager as well as settings, and opens no file dialogs', async () => {
  const calls: string[][] = []
  let exists = false
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'run') exists = true
    if (args[0] === 'exec' && args.includes('sh') && args.includes('-c')) return { ...ok, stdout: 'isolated', combined: 'isolated' }
    return ok
  }
  await createDockerBox('img', { lazyStart: true, docker }).execArgv!('a1', ['true'])
  const prov = calls.find((c) => c.some((a) => a.includes('URLBlocklist')))!
  const policy = prov.find((a) => a.includes('URLBlocklist'))!
  const list = JSON.parse(/'(\{"URLBlocklist":[^']*\})'/.exec(policy)![1]) as { URLBlocklist: string[]; AllowFileSelectionDialogs?: boolean }
  assert.deepEqual(list.URLBlocklist, ['file://*', 'devtools://*', 'chrome://settings/*', 'chrome://password-manager/*'])
  assert.equal(list.AllowFileSelectionDialogs, false)
})

test('image :4: accessibility packages, one private bus per user, the broker gains only --force-renderer-accessibility, no EXPOSE, no sudo, no shared group', () => {
  assert.equal(DISPLAY_BOX_IMAGE, 'boathouse-box-display:4')
  const code = read('Dockerfile').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')
  assert.match(read('Dockerfile').split('\n')[0], /tag boathouse-box-display:4\)/)
  const pkgs = [...code.matchAll(/apt-get install[^&]*/g)].flatMap((m) => m[0].split(/\s+/).filter((w) => /^[a-z0-9][a-z0-9.+-]*$/.test(w)))
  for (const need of ['at-spi2-core', 'dbus', 'dbus-x11', 'python3-gi', 'gir1.2-atspi-2.0']) assert.ok(pkgs.includes(need), need)
  assert.match(code, /COPY[^\n]*box-a11y box-a11y-bus/)
  assert.ok(!/EXPOSE|sudo|usermod|addgroup|adduser/.test(code))
  assert.match(code, /^FROM node:20-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5$/m)
  // exactly one new broker flag, and it is the accessibility one
  const spawn = /spawn\('\/usr\/bin\/chromium', \[([^\]]*)\]/.exec(read('box-cdp-broker'))![1]
  assert.equal(spawn, "'--no-sandbox', '--no-first-run', '--window-position=0,0', '--window-size=1280,756', '--user-data-dir=/home/chrome/.chrome-profile', '--remote-debugging-pipe', '--force-renderer-accessibility', ...process.argv.slice(2)")
  assert.ok(!/remote-debugging-port|9222/.test(read('box-cdp-broker')))
  // one bus per user, in a mode-700 directory inside that user's own home, no TCP
  const bus = read('box-a11y-bus')
  assert.match(bus, /case \$U in box \| chrome\)/)
  assert.match(bus, /chmod 700 "\$R"/)
  assert.match(bus, /\/home\/\$U\/\.a11y-run/)
  assert.match(bus, /unix:path=/)
  assert.ok(!/tcp:|:host=|listen=tcp|nonce-tcp|0\.0\.0\.0/.test(bus))
  assert.match(read('box-display'), /box-a11y-bus/)
  assert.match(read('box-term-listen'), /box-a11y-bus env/)
  assert.match(read('box-browser'), /box-a11y-bus env/)
  const env = read('box-env.sh')
  assert.match(env, /GTK_MODULES=gail:atk-bridge QT_ACCESSIBILITY=1 NO_AT_BRIDGE=0/)
  assert.match(env, /id -un\)" = box/) // the Bot's shell only
  // the helper: never a shell, never eval, flags in --flag=VALUE form
  const helper = read('box-a11y')
  assert.ok(!/os\.system|shell=True|\beval\(|\bexec\(/.test(helper))
  assert.match(helper, /not a\.startswith\('--'\) or '=' not in a/)
  assert.match(helper, /'password'/)
})
