import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_COMMAND_PREFS, INSTANT_COMMAND_KINDS, INSTANT_COMMAND_TARGETS, MEDIA_KEYS, SEARCH_ENGINES, WINDOW_POSITIONS, type AppleSttEvent } from '@boathouse/protocol'
import type { ActApp, ActOp } from './actProc'
import {
  auditBody, commandLine, commandPrefs, createCommandsHost, createHoldRouter, denied, matchCommand, FINAL_TIMEOUT_MS, MAX_HOLD_MS,
  type Command, type RouterDeps,
} from './commands'

const APPS: ActApp[] = [
  { name: 'Calendar', bundleId: 'com.apple.iCal' },
  { name: 'TextEdit', bundleId: 'com.apple.TextEdit' },
  { name: 'Mail', bundleId: 'com.apple.mail' },
  { name: 'Safari', bundleId: 'com.apple.Safari' },
  { name: 'Notes', bundleId: 'com.apple.Notes' },
  { name: 'Google Chrome', bundleId: 'com.google.Chrome' },
  { name: 'Chrome Canary', bundleId: 'com.google.Chrome.canary' },
]
const m = (t: string, apps = APPS, s: 'off' | 'duckduckgo' = 'duckduckgo') => matchCommand(t, apps, s)

test('closed kinds are exactly four', () => {
  assert.deepEqual([...INSTANT_COMMAND_KINDS], ['open-app', 'window', 'media', 'search'])
})

test('matcher: apps', () => {
  assert.deepEqual(m('Open Calendar.'), { kind: 'open-app', bundleId: 'com.apple.iCal', name: 'Calendar' })
  assert.equal(m('open text edit'), null) // "edit" is a deny word: refused before any grammar
  assert.equal((m('open textedit') as { bundleId: string }).bundleId, 'com.apple.TextEdit')
  assert.equal((m('Open TextEdit.') as { bundleId: string }).bundleId, 'com.apple.TextEdit')
  assert.equal(m('open delete apps', [...APPS, { name: 'Delete Apps', bundleId: 'com.x.del' }]), null)
  assert.equal((m('open face time', [...APPS, { name: 'FaceTime', bundleId: 'com.apple.FaceTime' }]) as { bundleId: string }).bundleId, 'com.apple.FaceTime')
  assert.equal((m('launch the safari app') as { bundleId: string }).bundleId, 'com.apple.Safari')
  assert.equal((m('open mail') as { bundleId: string }).bundleId, 'com.apple.mail')
  assert.equal(m('open nothing here'), null)
  assert.equal(m('open chrome'), null) // two tier-2 candidates
  assert.equal((m('open google chrome') as { bundleId: string }).bundleId, 'com.google.Chrome')
  const dup = [...APPS, { name: 'Calendar', bundleId: 'com.other.cal' }, { name: 'My Calendar Pro', bundleId: 'com.third.cal' }]
  assert.equal(m('open calendar', dup), null) // tier 1 ambiguity wins over a tier 2 hit
  assert.equal(m('open ca'), null)
  for (const t of ['open /etc/passwd', 'open https://evil.com', 'open file://x', 'open c:\\x', 'open evil.com', 'open www.x.org', 'open ~/a/b']) assert.equal(m(t), null, t)
})

test('matcher: windows and media', () => {
  assert.deepEqual(m('Move window left'), { kind: 'window', position: 'left' })
  assert.deepEqual(m('move window up'), { kind: 'window', position: 'top' })
  assert.deepEqual(m('move window to the bottom'), { kind: 'window', position: 'bottom' })
  assert.deepEqual(m('full screen'), { kind: 'window', position: 'maximize' })
  assert.deepEqual(m('move window to the next display'), { kind: 'window', position: 'next-display' })
  assert.deepEqual(m('play'), { kind: 'media', key: 'play-pause' })
  assert.deepEqual(m('Next song!'), { kind: 'media', key: 'next' })
  assert.deepEqual(m('turn it down'), { kind: 'media', key: 'volume-down' })
  assert.deepEqual(m('mute'), { kind: 'media', key: 'mute' })
})

test('matcher: near-homophones and everything else fall through', () => {
  for (const t of ['pay', 'pay the rent', 'pays', 'paws', 'delete window', 'send email to bob', 'search for how to delete my account', 'search for tide tables and send it to bob',
    'move window left please', 'close window', 'quit', 'type hello', 'run ls', '', '   ', 'play\nnext', 'hello there', 'open', 'search for']) assert.equal(m(t), null, JSON.stringify(t))
  assert.equal(m('search for tide tables', APPS, 'off'), null)
  assert.equal(m(`search for ${'a'.repeat(201)}`), null)
  assert.ok(m(`search for ${'a'.repeat(200)}`))
})

test('matcher: search url is the engine url plus the encoded query', () => {
  const c = m('search for a&b=c d') as Extract<Command, { kind: 'search' }>
  assert.equal(c.url, `${SEARCH_ENGINES[0].url}a%26b%3Dc%20d`)
  assert.ok(SEARCH_ENGINES.some((e) => c.url.startsWith(e.url)))
  assert.equal((m('search the web for owls') as { query: string }).query, 'owls')
})

test('deny corpus', () => {
  for (const t of ['send it', 'Sending now', 'sent', 'forward this', 'reply to him', 'tweet that', 'post it', 'share the doc', 'email bob', 'text mom', 'message her',
    'pay him', 'paid', 'payment due', 'buy milk', 'bought it', 'purchase that', 'order pizza', 'checkout now', 'venmo her', 'wire money', 'transfer funds',
    'delete it', 'remove file', 'erase disk', 'trash that', 'wipe it', 'destroy', 'purge', 'rm -rf', 'uninstall app', 'quit app', 'close it', 'kill it', 'run it', 'execute', 'type this', 'shutdown']) {
    assert.equal(denied(t), true, t)
  }
  for (const t of ['open mail', 'open messages', 'play music', 'volume up', 'search for owls', 'paws', 'display']) assert.equal(denied(t), false, t)
})

test('line and audit never include the search words', () => {
  const c = m('search for secret plans') as Command
  assert.ok(!commandLine(c).includes('secret'))
  assert.deepEqual(auditBody(c), { kind: 'search', target: 'duckduckgo' })
  assert.deepEqual(auditBody(m('open calendar') as Command), { kind: 'open-app', target: 'app' })
  assert.equal(commandLine(m('open calendar') as Command), 'Opened Calendar')
  assert.equal(commandLine(m('pause') as Command), 'Paused or played music')
})

test('every audit body the desktop can send is on the server allowlist', () => {
  const all: Command[] = [
    m('open calendar') as Command,
    ...WINDOW_POSITIONS.map((position) => ({ kind: 'window', position }) as Command),
    ...MEDIA_KEYS.map((key) => ({ kind: 'media', key }) as Command),
    ...SEARCH_ENGINES.map((e) => ({ kind: 'search', engine: e.id, query: 'q', url: e.url }) as Command),
  ]
  for (const c of all) assert.ok(INSTANT_COMMAND_TARGETS[auditBody(c).kind].includes(auditBody(c).target), JSON.stringify(auditBody(c)))
})

// ---- router ----
function rig(over: Partial<RouterDeps> = {}) {
  const log: string[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let n = 0
  const shown: string[] = []
  let text = 'open calendar'
  const d: RouterDeps = {
    enabled: () => true,
    blocked: () => false,
    stt: { start: () => log.push('start'), commit: () => log.push('commit'), discard: () => log.push('discard') },
    apps: () => APPS,
    search: () => 'duckduckgo',
    run: async (c) => { log.push(`run:${c.kind}`); return { ok: true } },
    audit: (c) => { log.push(`audit:${c.kind}`) },
    show: (t) => { shown.push(t) },
    clearShow: () => log.push('clear'),
    setTimer: (fn, ms) => { timers.set(++n, { fn, ms }); return n },
    clearTimer: (t) => { timers.delete(t as number) },
    ...over,
  }
  const r = createHoldRouter(d)
  const releases: string[] = []
  const rel = (tag = '') => (p: 'up' | 'cancel') => { releases.push(tag + p); log.push(`release:${p}`) }
  const fire = (ms: number) => { for (const [k, t] of [...timers]) if (t.ms === ms) { timers.delete(k); t.fn() } }
  // The helper sends one final per segment, then done; only done decides.
  const seg = (t: string) => r.onStt({ t: 'final', text: t } as AppleSttEvent)
  const done = () => r.onStt({ t: 'done' })
  const say = (t: string) => { seg(t); done() }
  return { r, log, releases, rel, fire, shown, say, seg, done, timers, setText: (t: string) => { text = t }, text: () => text }
}

test('router: non-match releases up exactly once', () => {
  const x = rig()
  x.r.down(); x.r.up(x.rel()); x.say('hello world'); x.say('hello again')
  assert.deepEqual(x.releases, ['up'])
  assert.deepEqual(x.log.filter((l) => l.startsWith('run')), [])
})

test('router: match releases cancel before audit and run', async () => {
  const x = rig()
  x.r.down(); x.r.up(x.rel()); x.say('Open Calendar.')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.releases, ['cancel'])
  assert.deepEqual(x.log.filter((l) => /release|audit|run/.test(l)), ['release:cancel', 'audit:open-app', 'run:open-app'])
  assert.deepEqual(x.shown, ['Opened Calendar'])
})

test('router: failed run shows the error, never the words', async () => {
  const x = rig({ run: async () => ({ ok: false, error: 'Allow Accessibility in System Settings to do that' }) })
  x.r.down(); x.r.up(x.rel()); x.say('search for private words')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.shown, ['Allow Accessibility in System Settings to do that'])
  for (const s of x.shown) assert.ok(!s.includes('private'))
})

test('router: timeout releases up, a late final does nothing', async () => {
  const x = rig()
  x.r.down(); x.r.up(x.rel()); x.fire(FINAL_TIMEOUT_MS)
  x.say('open calendar')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.releases, ['up'])
  assert.ok(x.log.includes('discard'))
  assert.ok(!x.log.some((l) => l.startsWith('run')))
})

test('router: a deny phrase spoken before a pause blocks the command spoken after it', async () => {
  const x = rig()
  x.r.down(); x.seg('delete everything'); x.r.up(x.rel()); x.seg('open calendar'); x.done()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.releases, ['up'])
  assert.ok(!x.log.some((l) => l.startsWith('run') || l.startsWith('audit')))
})

test('router: segments are judged as one utterance', async () => {
  const x = rig()
  x.r.down(); x.seg('open'); x.r.up(x.rel()); x.seg('calendar'); x.done()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.releases, ['cancel'])
  assert.deepEqual(x.log.filter((l) => l.startsWith('run')), ['run:open-app'])
  const y = rig()
  y.r.down(); y.seg('open calendar'); y.seg('and delete the files'); y.r.up(y.rel()); y.done()
  assert.deepEqual(y.releases, ['up'])
  assert.ok(!y.log.some((l) => l.startsWith('run')))
})

test('router: a final without done never runs; the timeout releases up. An empty done releases up', async () => {
  const x = rig()
  x.r.down(); x.r.up(x.rel()); x.seg('open calendar')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.releases, [])
  assert.ok(!x.log.some((l) => l.startsWith('run')))
  x.fire(FINAL_TIMEOUT_MS)
  assert.deepEqual(x.releases, ['up'])
  x.done()
  assert.deepEqual(x.releases, ['up'])
  const y = rig()
  y.r.down(); y.r.up(y.rel()); y.done()
  assert.deepEqual(y.releases, ['up'])
})

test('router: error and exit release up', () => {
  for (const t of ['error', 'exit'] as const) {
    const x = rig()
    x.r.down(); x.r.up(x.rel()); x.r.onStt(t === 'error' ? { t, message: 'x' } : { t })
    x.say('open calendar')
    assert.deepEqual(x.releases, ['up'])
  }
})

test('router: disabled, blocked and aborted release up synchronously and never start stt', () => {
  for (const over of [{ enabled: () => false }, { blocked: () => true }] as Partial<RouterDeps>[]) {
    const x = rig(over)
    x.r.down(); x.r.up(x.rel())
    assert.deepEqual(x.releases, ['up'])
    assert.ok(!x.log.includes('start'))
  }
  const y = rig()
  y.r.down(); y.r.abort(); y.r.up(y.rel())
  assert.deepEqual(y.releases, ['up'])
  assert.ok(y.log.includes('discard'))
})

test('router: blocked at final time does not run', async () => {
  let b = false
  const x = rig({ blocked: () => b })
  x.r.down(); x.r.up(x.rel()); b = true; x.say('open calendar')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(x.releases, ['up'])
  assert.ok(!x.log.some((l) => l.startsWith('run')))
})

test('router: max hold discards, shows once, and the up releases up', () => {
  const x = rig()
  x.r.down(); x.fire(MAX_HOLD_MS)
  assert.ok(x.log.includes('discard'))
  assert.deepEqual(x.shown, ['Hold too long, stopped listening'])
  x.r.up(x.rel())
  assert.deepEqual(x.releases, ['up'])
})

test('router: Listening shows only after a held 300 ms and clears on release', () => {
  const x = rig()
  x.r.down(); x.r.up(x.rel())
  assert.deepEqual(x.shown, []) // a tap never flashes
  x.say('hi')
  const y = rig()
  y.r.down(); y.fire(300)
  assert.deepEqual(y.shown, ['Listening'])
  y.r.up(y.rel())
  assert.ok(y.log.includes('clear'))
})

test('router: double up is safe, re-press while waiting flushes up', () => {
  const x = rig()
  x.r.down(); x.r.up(x.rel('a')); x.r.up(x.rel('b'))
  assert.deepEqual(x.releases, []) // the first release is pending; the second up is ignored
  x.r.down()
  assert.deepEqual(x.releases, ['aup'])
  x.r.up(x.rel('c')); x.say('hello')
  assert.deepEqual(x.releases, ['aup', 'cup'])
})

// ---- host ----
function hostRig(prefs = { on: true, search: 'duckduckgo' } as ReturnType<typeof commandPrefs>) {
  const ops: ActOp[] = []
  const opened: string[] = []
  const audits: unknown[] = []
  let cur = prefs
  const sttSent: string[] = []
  const host = createCommandsHost({
    prefs: { get: () => cur, set: (p) => { cur = p } },
    act: { request: async (op) => { ops.push(op); return op.op === 'apps' ? { ok: true, apps: APPS } : op.op === 'trusted' ? { ok: true, trusted: true } : { ok: true } }, close: () => {} },
    stt: { open: async () => true, send: (k) => { sttSent.push(k) }, close: () => {} },
    openUrl: (u) => { opened.push(u) },
    openAccessibility: () => {},
    audit: (b) => { audits.push(b) },
    show: () => {},
    clearShow: () => {},
    locked: () => false,
    halted: () => false,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  })
  return { host, ops, opened, audits, sttSent, prefs: () => cur }
}
const tick = () => new Promise((r) => setTimeout(r, 5))

test('host: handler keys are exactly the five channels', () => {
  assert.deepEqual(Object.keys(hostRig().host.handlers).sort(), ['commands:callActive', 'commands:getSettings', 'commands:openAccessibility', 'commands:setSettings', 'commands:status'])
})

test('host: hostile payloads never run a command, touch act beyond apps/trusted, or open a url', async () => {
  const x = hostRig()
  const hostile: unknown[] = [{ op: 'media', key: 'x' }, { kind: 'search', url: 'file:///x' }, 'rm -rf /', { op: 'open', bundleId: 'com.apple.Terminal' }, null, 42, [], { on: true, search: 'evil', command: { kind: 'media', key: 'mute' } }]
  for (const [name, fn] of Object.entries(x.host.handlers)) for (const p of hostile) { try { await fn(p) } catch { /* a handler may throw on junk */ } void name }
  await tick()
  for (const o of x.ops) assert.ok(o.op === 'apps' || o.op === 'trusted', JSON.stringify(o))
  assert.deepEqual(x.opened, [])
  assert.deepEqual(x.audits, [])
  assert.deepEqual(x.sttSent, [])
})

test('host: prefs reject unknown engines; defaults are off', async () => {
  assert.deepEqual(commandPrefs(undefined), DEFAULT_COMMAND_PREFS)
  assert.deepEqual(commandPrefs({ on: 'yes', search: 'altavista' }), { on: false, search: 'off' })
  const x = hostRig({ on: false, search: 'off' })
  assert.deepEqual(await x.host.handlers['commands:setSettings']!({ search: 'http://evil/?q=' }), { on: false, search: 'off' })
  assert.deepEqual(await x.host.handlers['commands:setSettings']!({ search: 'brave' }), { on: false, search: 'brave' })
})

test('host: status is cached and never calls act', async () => {
  const x = hostRig()
  assert.deepEqual(x.host.handlers['commands:status']!(), { accessibility: null })
  assert.equal(x.ops.length, 0)
  x.host.sync(); await tick()
  assert.deepEqual(x.host.handlers['commands:status']!(), { accessibility: true })
})

test('host: a hold runs the matched command through act, and callActive blocks', async () => {
  const x = hostRig()
  x.host.sync(); await tick()
  x.host.route.down(); await tick()
  const rel: string[] = []
  x.host.route.up((p) => rel.push(p))
  x.host.onStt({ t: 'final', text: 'move window left' }); x.host.onStt({ t: 'done' }); await tick()
  assert.deepEqual(rel, ['cancel'])
  assert.deepEqual(x.ops.filter((o) => o.op === 'window'), [{ op: 'window', position: 'left' }])
  assert.deepEqual(x.audits, [{ kind: 'window', target: 'left' }])
  x.host.handlers['commands:callActive']!(true)
  const rel2: string[] = []
  x.host.route.down(); x.host.route.up((p) => rel2.push(p))
  assert.deepEqual(rel2, ['up'])
  x.host.handlers['commands:callActive']!(false)
  x.host.route.down(); x.host.handlers['commands:callActive']!(1); x.host.route.up((p) => rel2.push(p)); x.host.onStt({ t: 'final', text: 'mute' }); x.host.onStt({ t: 'done' }); await tick()
  assert.equal(rel2.at(-1), 'up')
})

test('host: search opens only the engine url; an app outside the list is refused', async () => {
  const x = hostRig()
  x.host.sync(); await tick()
  x.host.route.down(); await tick(); x.host.route.up(() => {}); x.host.onStt({ t: 'final', text: 'search for owls' }); x.host.onStt({ t: 'done' }); await tick()
  assert.deepEqual(x.opened, [`${SEARCH_ENGINES[0].url}owls`])
  const y = hostRig({ on: true, search: 'off' })
  y.host.sync(); await tick()
  y.host.route.down(); await tick(); y.host.route.up(() => {}); y.host.onStt({ t: 'final', text: 'search for owls' }); y.host.onStt({ t: 'done' }); await tick()
  assert.deepEqual(y.opened, [])
})

test('host: halt kills and refuses; nothing starts while halted', async () => {
  let halted = false
  const sent: string[] = []
  let closed = 0
  const host = createCommandsHost({
    prefs: { get: () => ({ on: true, search: 'off' }), set: () => {} },
    act: { request: async () => ({ ok: true }), close: () => { closed++ } },
    stt: { open: async () => true, send: (k) => { sent.push(k) }, close: () => { closed++ } },
    openUrl: () => {}, openAccessibility: () => {}, audit: () => {}, show: () => {}, clearShow: () => {},
    locked: () => false, halted: () => halted, setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  })
  halted = true
  host.halt()
  assert.equal(closed, 2)
  const rel: string[] = []
  host.route.down(); host.route.up((p) => rel.push(p))
  await tick()
  assert.deepEqual(rel, ['up'])
  assert.deepEqual(sent, [])
})

// ---- source contracts ----
const MAIN = new URL('.', import.meta.url).pathname
const SRC = join(MAIN, '..')
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []))
const read = (f: string) => readFileSync(f, 'utf8')

test('source: actProc is imported only by commands and commandsPlugin', () => {
  const importers = readdirSync(MAIN).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && /from '\.\/actProc'/.test(read(join(MAIN, f)))).sort()
  assert.deepEqual(importers, ['commands.ts', 'commandsPlugin.ts'])
})

test('source: renderer and preload never reach the act helper or the matcher', () => {
  for (const f of [...walk(join(SRC, 'preload')), ...walk(join(SRC, 'renderer'))]) {
    const s = read(f)
    assert.ok(!s.includes('boathouse-act'), f)
    assert.ok(!/actProc|main\/commands'|\/commands\.js'/.test(s), f)
  }
  const preload = read(join(SRC, 'preload/index.ts'))
  assert.ok(!/['"]act:|desktop:act|commands:run/.test(preload))
  const chans = [...preload.matchAll(/invoke\('commands:(\w+)'/g)].map((x) => x[1]).sort()
  assert.deepEqual(chans, ['callActive', 'getSettings', 'openAccessibility', 'setSettings', 'status'])
})

test("source: the renderer's appleSttSend check does not allow 'M'", () => {
  const s = read(join(MAIN, 'voicePlugin.ts'))
  const line = s.split('\n').find((l) => l.includes("kind !== 'S'"))!
  assert.ok(line && !line.includes("'M'"))
})
