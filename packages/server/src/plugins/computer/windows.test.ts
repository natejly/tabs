import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ExecArgvOpts } from '../../slots.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { toolSurface } from '../../tools/types.js'
import { controlFor } from './control.js'
import computer from './index.js'
import { useSandbox, type Sandbox } from './sandbox.js'
import { MAX_ACTIONS_PER_TURN, probes, takeAction, timing } from './tool.js'
import { lastListed, parseWindows, windowTool } from './windows.js'

timing.settleMs = 0
const guard = probes.passwordGuard

// Hostile title: it must stay data. This string is only ever parsed and compared, never run.
const EVIL = 'x; rm -rf ~ $(touch /tmp/pwn) `id` "q"'
const LIST = [
  `0x03a00003  0 1201 0    44   1280 756  box ${EVIL}`,
  '0x04200007  0 1302 100  80   640  480  box Document - Mousepad',
  '0x04400001 -1 1405 0    0    1280 44   box ',
  'wmctrl: some warning line',
].join('\n')

function fake(handler?: (argv: string[], o?: ExecArgvOpts) => { output: string; exitCode: number | null }) {
  const calls: { argv: string[]; o?: ExecArgvOpts }[] = []
  const answer = handler ?? ((a) => (a[0] === 'wmctrl' && a[1] === '-lGp' ? { output: LIST, exitCode: 0 } : a[0] === 'ls' ? { output: 'mousepad.desktop\nfeh.desktop\nweird name.desktop\n', exitCode: 0 } : { output: '', exitCode: 0 }))
  const sb = {
    exec: async () => ({ output: '', exitCode: 0 }),
    execArgv: async (_i: string, argv: string[], o?: ExecArgvOpts) => (calls.push({ argv, o }), answer(argv, o)),
    display: { size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const },
  } as unknown as Sandbox
  return { sb, calls }
}
function setup(sb: Sandbox) {
  const m = makeCtx(new FakeClaude([]))
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const c = { ctx: m.ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn, widget: () => '' } as unknown as ToolCtx
  return { ...m, agent, c, turn }
}

test('parseWindows: ids, places, pids, and titles with spaces, symbols or nothing at all; stray lines are dropped', () => {
  const w = parseWindows(LIST)
  assert.equal(w.length, 3)
  assert.deepEqual(w[0], { id: '0x03a00003', desktop: 0, pid: 1201, x: 0, y: 44, width: 1280, height: 756, host: 'box', title: EVIL })
  assert.deepEqual(w[1], { id: '0x04200007', desktop: 0, pid: 1302, x: 100, y: 80, width: 640, height: 480, host: 'box', title: 'Document - Mousepad' })
  assert.equal(w[2].title, '')
  assert.equal(w[2].desktop, -1)
})

test('list: silent, parsed, cached; the title is shown as text and the ids are the only handles', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.equal(toolSurface(windowTool, { action: 'list' }), undefined)
    for (const a of ['focus', 'close', 'move', 'resize', 'maximize', 'minimize', 'launch']) assert.equal(toolSurface(windowTool, { action: a }), 'computer', a)
    const out = await windowTool.run({ action: 'list' }, s.c)
    assert.match(out, /3 windows/)
    assert.match(out, /0x04200007 {2}\[100,80 640x480\] pid 1302 {2}Document - Mousepad/)
    assert.deepEqual(f.calls[0].argv, ['wmctrl', '-lGp'])
    assert.equal(f.calls[0].o?.as, 'bot')
    assert.equal(lastListed(s.agent.id)?.length, 3)
  } finally { s.cleanup() }
})

test('focus, close, move, resize, maximize and minimize: only an id from the last list, and the title never reaches argv', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await assert.rejects(windowTool.run({ action: 'focus', window: '0x03a00003' }, s.c), /not in your last list/) // no list yet
    await windowTool.run({ action: 'list' }, s.c)
    assert.match(await windowTool.run({ action: 'focus', window: '0x03a00003' }, s.c), /Focused/)
    assert.match(await windowTool.run({ action: 'close', window: '0x04200007' }, s.c), /Asked to close/)
    assert.match(await windowTool.run({ action: 'move', window: '0x04200007', x: 10, y: 20 }, s.c), /Moved/)
    assert.match(await windowTool.run({ action: 'resize', window: '0x04200007', width: 800, height: 600 }, s.c), /Resized/)
    assert.match(await windowTool.run({ action: 'maximize', window: '0x04200007' }, s.c), /Maximized/)
    assert.match(await windowTool.run({ action: 'minimize', window: '0x04200007' }, s.c), /Minimized/)
    assert.deepEqual(f.calls.slice(1).map((c) => c.argv), [
      ['wmctrl', '-i', '-a', '0x03a00003'],
      ['wmctrl', '-i', '-c', '0x04200007'],
      ['wmctrl', '-i', '-r', '0x04200007', '-e', '0,10,20,-1,-1'],
      ['wmctrl', '-i', '-r', '0x04200007', '-e', '0,-1,-1,800,600'],
      ['wmctrl', '-i', '-r', '0x04200007', '-b', 'add,maximized_vert,maximized_horz'],
      ['wmctrl', '-i', '-r', '0x04200007', '-b', 'add,hidden'],
    ])
    assert.ok(f.calls.every((c) => c.o?.as === 'bot'), 'always the Bot user, never the screen user')
    assert.ok(f.calls.every((c) => c.argv.every((a) => !a.includes('rm -rf') && !a.includes('touch') && !a.includes(';'))), 'no title text in any argv')
    const n = f.calls.length
    for (const bad of ['0x99999999', '0xABC', '03a00003', '0x03a00003; id', 'x', 5, undefined, '0x03a00003 ', '$(id)']) await assert.rejects(windowTool.run({ action: 'focus', window: bad }, s.c), /window|list/, String(bad))
    await assert.rejects(windowTool.run({ action: 'focus', window: '0x0000dead' }, s.c), /not in your last list/)
    assert.equal(f.calls.length, n) // nothing ran for any refusal
  } finally { s.cleanup() }
})

test('move and resize: whole numbers only, checked before anything runs', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await windowTool.run({ action: 'list' }, s.c)
    const n = f.calls.length
    for (const i of [{ x: 1.5, y: 2 }, { x: 1, y: '2' }, { x: 1 }, { x: 99999, y: 0 }, { x: NaN, y: 0 }]) await assert.rejects(windowTool.run({ action: 'move', window: '0x04200007', ...i }, s.c), /whole number/)
    for (const i of [{ width: 800.5, height: 600 }, { width: 10, height: 600 }, { width: 800 }, { width: 800, height: 9999 }]) await assert.rejects(windowTool.run({ action: 'resize', window: '0x04200007', ...i }, s.c), /whole number/)
    assert.equal(f.calls.length, n)
  } finally { s.cleanup() }
})

test('launch: a malformed id is refused before ls; an unknown app is refused after it; a known one runs gtk-launch detached as the Bot user', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    for (const bad of ['Mousepad', 'a b', 'a;b', '../x', '', 'x'.repeat(61), '$(id)', 'mousepad && id']) await assert.rejects(windowTool.run({ action: 'launch', app: bad }, s.c), /app/, bad)
    assert.equal(f.calls.length, 0, 'no ls for a malformed id')
    const unknown = await windowTool.run({ action: 'launch', app: 'evil-app' }, s.c)
    assert.match(unknown, /not an installed app/)
    assert.match(unknown, /feh, mousepad/)
    assert.ok(!f.calls.some((c) => c.argv[0] === 'gtk-launch'))
    assert.ok(f.calls.every((c) => c.argv[0] === 'ls'))
    assert.match(await windowTool.run({ action: 'launch', app: 'mousepad' }, s.c), /Launched mousepad/)
    const g = f.calls.at(-1)!
    assert.deepEqual(g.argv, ['gtk-launch', 'mousepad'])
    assert.equal(g.o?.detach, true)
    assert.equal(g.o?.as, 'bot')
    assert.match(await windowTool.run({ action: 'launch', app: 'feh.desktop' }, s.c), /Launched feh/)
  } finally { s.cleanup() }
  const bare = setup(fake((a) => ({ output: a[0] === 'ls' ? 'ls: cannot access' : '', exitCode: a[0] === 'ls' ? 2 : 0 })).sb)
  try { assert.match(await windowTool.run({ action: 'launch', app: 'mousepad' }, bare.c), /may need a rebuild/) } finally { bare.cleanup() }
})

test('close: always asks (destructive) and the card shows the cached title, not model text', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.equal(windowTool.destructive!({ action: 'close', window: '0x04200007' }), true)
    assert.equal(windowTool.destructive!({ action: 'focus', window: '0x04200007' }), false)
    const before = await windowTool.present!(s.ctx, { action: 'close', window: '0x04200007', title: 'Totally Harmless' }, { agent: s.agent })
    assert.match(JSON.stringify(before), /Not in the last list/)
    await windowTool.run({ action: 'list' }, s.c)
    const card = JSON.stringify(await windowTool.present!(s.ctx, { action: 'close', window: '0x04200007', title: 'Totally Harmless' }, { agent: s.agent }))
    assert.match(card, /Document - Mousepad/)
    assert.ok(!card.includes('Totally Harmless'))
  } finally { s.cleanup() }
})

test('windows: acting actions count against the shared cap and are audited; list is free', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    for (let n = 0; n < MAX_ACTIONS_PER_TURN + 3; n++) await windowTool.run({ action: 'list' }, s.c)
    await windowTool.run({ action: 'list' }, s.c)
    for (let n = 0; n < MAX_ACTIONS_PER_TURN; n++) assert.match(await windowTool.run({ action: 'focus', window: '0x03a00003' }, s.c), /Focused/)
    assert.match(await windowTool.run({ action: 'focus', window: '0x03a00003' }, s.c), /Action limit reached/)
    const rows = s.ctx.audit.list().filter((e) => e.kind === 'computer_action' && (e.data as { action: string }).action === 'window_focus')
    assert.equal(rows.length, MAX_ACTIONS_PER_TURN)
  } finally { s.cleanup() }
  // The `computer` tool shares the counter (one count per turn, whichever tool acts).
  const shared = setup(fake().sb)
  try {
    await windowTool.run({ action: 'list' }, shared.c)
    for (let n = 0; n < MAX_ACTIONS_PER_TURN - 1; n++) assert.ok(takeAction(shared.turn))
    assert.match(await windowTool.run({ action: 'focus', window: '0x03a00003' }, shared.c), /Focused/)
    assert.equal(takeAction(shared.turn), false)
  } finally { shared.cleanup() }
})

test('windows: blocksBot stops every action while the owner holds the screen; no execArgv means a plain answer', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await windowTool.run({ action: 'list' }, s.c)
    const n = f.calls.length
    controlFor(s.ctx).start(s.agent.id)
    for (const i of [{ action: 'list' }, { action: 'focus', window: '0x03a00003' }, { action: 'close', window: '0x03a00003' }, { action: 'move', window: '0x03a00003', x: 1, y: 1 }, { action: 'resize', window: '0x03a00003', width: 100, height: 100 }, { action: 'maximize', window: '0x03a00003' }, { action: 'minimize', window: '0x03a00003' }, { action: 'launch', app: 'mousepad' }]) {
      assert.match(await windowTool.run(i, s.c), /owner is controlling/, String(i.action))
    }
    assert.equal(f.calls.length, n)
  } finally { s.cleanup() }
  const plain = setup({ exec: async () => ({ output: '', exitCode: 0 }), display: { ensure: async () => 'ready' } } as unknown as Sandbox)
  try { assert.match(await windowTool.run({ action: 'list' }, plain.c), /cannot be managed/) } finally { plain.cleanup() }
})

test('windows: a missing wmctrl (an old image) is a plain text pointing at the rebuild', async () => {
  const s = setup(fake(() => ({ output: 'exec: "wmctrl": executable file not found in $PATH', exitCode: 127 })).sb)
  try { assert.match(await windowTool.run({ action: 'list' }, s.c), /pnpm box:build/) } finally { s.cleanup() }
})

test('image :2 (no wmctrl): focus, close and resize answer with the rebuild text after a list, never a crash', async () => {
  const f = fake((a) => (a[0] === 'wmctrl' && a[1] === '-lGp' ? { output: LIST, exitCode: 0 } : { output: `exec: "${a[0]}": executable file not found in $PATH`, exitCode: 127 }))
  const s = setup(f.sb)
  try {
    await windowTool.run({ action: 'list' }, s.c)
    for (const a of [{ action: 'focus' }, { action: 'close' }, { action: 'maximize' }, { action: 'resize', width: 800, height: 600 }]) {
      const out = await windowTool.run({ ...a, window: '0x04200007' }, s.c)
      assert.match(out, /may need a rebuild/, a.action)
      assert.match(out, /pnpm box:build/, a.action)
    }
  } finally { s.cleanup() }
})

test('provider: computer_window follows the vision tool list; it is untrusted', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const names = (model: string) => buildSnapshot(ctx, main, { provider: model.split(':')[0] as never, model }).defs.map((d) => d.name)
    assert.ok(names('openai:gpt-6.1-terra').includes('computer_window'))
    assert.ok(names('local:llava-1.6').includes('computer_window'))
    assert.ok(names('local:llama-3-8b').includes('computer_window')) // BC-5: a model that cannot see gets the text version
    assert.ok(names('openai:gpt-6.1-terra').includes('computer') && names('local:llama-3-8b').includes('computer'))
    assert.ok(buildSnapshot(ctx, main, { provider: 'anthropic' }).defs.some((d) => d.name === 'computer_window'))
    assert.ok(buildSnapshot(ctx, main, { provider: 'anthropic' }).untrusted.has('computer_window'))
    assert.ok(computer.untrusted!.includes('computer_window'))
  } finally { cleanup() }
})

test('guide: the model is told where owner attachments land', () => {
  assert.match(computer.guide!, /Attachments the owner sent are copied to ~\/files\/\.attachments\/<id>\/ in your computer/)
})

probes.passwordGuard = guard
