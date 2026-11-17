import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { toolSurface, type ToolCtx, type TurnState } from '../../tools/types.js'
import { LEGACY_PLUGINS } from '../builtin.js'
import { deniedCommand } from '../../../../daemon/src/deny.js'
import { stateDir } from '../../../../daemon/src/desktop.js'
import { argvFor, classify, commandFor, desktopTool, stateRoot, forgetSnapshots, haltDesktop, haltDesktopAgent, inFlight, rememberSnapshot, resolverFor, sessionId } from './desktop.js'
import computer from './index.js'
import { lookup, seedWith } from './axtree.js'

const mac = process.platform === 'darwin' ? {} : { skip: 'agent_desktop is Mac-only' }
const TREE = { role: 'window', name: 'Mail', children: [
  { role: 'button', name: 'Send', ref_id: '@s1:e1' }, { role: 'button', name: 'Buy now', ref_id: '@s1:e2' }, { role: 'securetextfield', name: 'Field', ref_id: '@s1:e3' },
  { role: 'tab', name: 'Archive', ref_id: '@s1:e4' }, { role: 'button', name: '', ref_id: '@s1:e5' }, { role: 'textfield', name: 'Subject', ref_id: '@s1:e6' },
  { role: 'button', name: 'Done', ref_id: '@s1:e10' }, { role: 'button', name: 'OK', ref_id: '@s1:e11' }, { role: 'AXButton', name: 'Done', ref_id: '@s1:e12' },
  { role: 'splitbutton', name: 'Done', ref_id: '@s1:e13' }, { role: 'radiobutton', name: 'Done', ref_id: '@s1:e14' }, { role: 'checkbox', name: 'Done', ref_id: '@s1:e15' },
  { role: 'button', name: 'Sign in', ref_id: '@s1:e16' }, { role: 'button', name: 'Pay now', ref_id: '@s1:e17' }, { role: 'popupbutton', name: 'Done', ref_id: '@s1:e18' },
  { role: 'menubutton', name: 'Done', ref_id: '@s1:e19' },
] }
const SNAP = JSON.stringify({ ok: true, data: { app: 'Mail', complete: true, tree: TREE } })
// Boathouse refs are handed out in tree order (e1, e2, ...): E(n) is the one for agent-desktop's @s1:e<n>; E(9) is not in the tree.
const SC = (s: { main: { id: string; currentSessionId: string } }) => `${s.main.id}:${s.main.currentSessionId}`
seedWith(() => 0) // refs count from e1 here; axtree.test.ts covers the random base
const E = (n: number) => `e${TREE.children.findIndex((c) => c.ref_id === `@s1:e${n}`) + 1}`
const AD_REF = (n: number) => `@s1:e${n}`

function setup(script: ConstructorParameters<typeof FakeClaude>[0] = [], o: { on?: boolean; home?: boolean; plugins?: string[]; mac?: 'ask' | 'always' } = {}) {
  forgetSnapshots()
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const { ctx } = m
  if (o.on !== false) ctx.settings.put({ plugins: { computer: { agentDesktop: true } } })
  const main = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: o.plugins ?? LEGACY_PLUGINS })
  if (o.home !== null as never) ctx.bridge.hello('m1', { label: 'Mac', localRoot: '/', supervised: false, localToolPermission: o.mac ?? 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, o.home !== false)
  const frames: RequestFrame[] = []
  // The daemon: records frames; a desktop read answers with a snapshot envelope, an exec (acting) with ok.
  ctx.bridge.request = (async (f: RequestFrame, r: { onFrame?: (x: ResponseFrame) => void }) => {
    frames.push(f)
    if (f.type === 'desktop') return { type: 'desktop', requestId: f.requestId, ok: true, exitCode: 0, stdout: f.op === 'snapshot' ? SNAP : '{"ok":true,"data":{"done":true}}' }
    r.onFrame?.({ type: 'client', requestId: 'x', stream: 'stdout', chunk: '{"ok":true,"data":{"done":true}}' } as ResponseFrame)
    return { type: 'control', requestId: 'x', event: 'exit', exitCode: 0 }
  }) as never
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const t = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }
  const c = { ctx, t, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'approval', tail() {}, attach() {}, source: 'user', isChild: false, turn } as unknown as ToolCtx
  return { ...m, claude, main, frames, c, t, turn }
}
type S = ReturnType<typeof setup>
const prep = (s: S, i: Record<string, unknown>) => desktopTool.prepare!(i, { ctx: s.ctx, t: s.t, turn: s.turn, signal: s.c.signal })
const names = (ctx: Ctx, agent: S['main'], provider: 'anthropic' | 'fireworks' = 'anthropic') => { const sn = buildSnapshot(ctx, agent, { provider }); return [...sn.defs.map((d) => d.name), ...sn.unloaded, ...sn.params.map((p) => (p as { name: string }).name)] }

test('off by default: not offered (direct or deferred), prepare and run refuse; on + mac plugin: offered; mac plugin removed: not offered', mac, async () => {
  const off = setup([], { on: false })
  try {
    for (const p of ['anthropic', 'fireworks'] as const) {
      assert.ok(!names(off.ctx, off.main, p).includes('agent_desktop'), p)
      assert.ok(!(await buildSystem(off.ctx, off.main, buildSnapshot(off.ctx, off.main, { provider: p }))).some((b) => b.text.includes('agent_desktop')), p)
    }
    await assert.rejects(prep(off, { action: 'status' }), /off/)
    await assert.rejects(desktopTool.run({ action: 'status', deviceId: 'm1' }, off.c), /off/)
    assert.equal(off.frames.length, 0)
  } finally { off.cleanup() }
  const on = setup()
  try {
    for (const p of ['anthropic', 'fireworks'] as const) assert.ok(names(on.ctx, on.main, p).includes('agent_desktop'), p)
    const noMac = on.ctx.agents.update(on.main.id, { plugins: LEGACY_PLUGINS.filter((x) => x !== 'mac') })
    assert.ok(!names(on.ctx, noMac).includes('agent_desktop'))
  } finally { on.cleanup() }
})

test('surface: reads are ungated, acting and unknown actions host_shell', () => {
  const sf = (action: unknown) => toolSurface(desktopTool, { action })
  assert.deepEqual(['status', 'snapshot'].map(sf), [undefined, undefined])
  assert.deepEqual(['click', 'type', 'key', 'send', 'launch', 'close_app', 'batch', undefined, 'screenshot'].map(sf), Array(9).fill('host_shell'))
})

test('classification: the server computes _sensitive and _element and ignores what the model sent', mac, async () => {
  const s = setup()
  try {
    rememberSnapshot(SC(s), TREE)
    const kind = async (i: Record<string, unknown>) => (await prep(s, i))._sensitive
    assert.equal(await kind({ action: 'send', keys: 'cmd+return' }), 'send')
    assert.equal(await kind({ action: 'click', ref: E(1) }), 'send') // "Send"
    assert.equal(await kind({ action: 'click', ref: E(2) }), 'payment') // "Buy now"
    assert.equal(await kind({ action: 'type', ref: E(3), text: 'x' }), 'login') // password field
    assert.equal(await kind({ action: 'key', keys: 'cmd+Return' }), 'send')
    assert.equal(await kind({ action: 'key', keys: 'KP_Enter' }), 'send')
    assert.equal(await kind({ action: 'type', ref: E(6), text: 'a\nb' }), 'send')
    await assert.rejects(prep(s, { action: 'click', ref: 'e99' }), /Unknown ref e99: take a new snapshot/) // unknown ref: refused before the owner is asked
    await assert.rejects(prep(s, { action: 'type', ref: 'e99', text: 'x' }), /Unknown ref/)
    assert.equal(classify(SC(s), { action: 'click', ref: 'e99' })._sensitive, 'send') // and classify itself still fails closed
    assert.equal(classify(SC(s), { action: 'type', ref: 'e99', text: 'x' })._sensitive, 'login')
    assert.equal(await kind({ action: 'click', ref: E(5) }), 'send') // unnamed icon button
    assert.equal(await kind({ action: 'click', ref: E(4) }), undefined) // plain named non-button (tab)
    // labels are not trusted: any button role gets a card; pickers and non-buttons do not; login/payment names keep priority
    for (const r of ['e10', 'e11', 'e12', 'e13']) assert.equal(await kind({ action: 'click', ref: E(Number(r.slice(1))) }), 'send', r)
    for (const r of ['e14', 'e15', 'e18', 'e19']) assert.equal(await kind({ action: 'click', ref: E(Number(r.slice(1))) }), undefined, r)
    assert.equal(await kind({ action: 'click', ref: E(16) }), 'login')
    assert.equal(await kind({ action: 'click', ref: E(17) }), 'payment')
    assert.equal(await kind({ action: 'key', keys: 'ctrl+Return' }), 'send') // Enter in a form
    assert.equal(await kind({ action: 'type', ref: E(6), text: 'hello' }), undefined)
    assert.equal(await kind({ action: 'key', keys: 'cmd+l' }), 'send') // any non-navigation combo may send
    assert.equal(await kind({ action: 'key', keys: 'cmd+shift+d' }), 'send')
    for (const k of ['tab', 'shift+tab', 'Down']) assert.equal(await kind({ action: 'key', keys: k }), undefined, k)
    // spoofing: the model claims nothing is sensitive and names a harmless element, and picks its own device
    const spoof = await prep(s, { action: 'click', ref: E(1), _sensitive: undefined, _element: '"Archive" button', device: 'x', deviceId: 'evil' })
    assert.equal(spoof._sensitive, 'send')
    assert.equal(spoof._element, '"Send" button')
    assert.deepEqual([spoof.device, spoof.deviceId], ['Mac', 'm1'])
    assert.equal((await prep(s, { action: 'click', ref: E(4), _sensitive: 'send' }))._sensitive, undefined) // and a claimed flag is dropped too
    // the card shows the real element, or the raw ref when unresolved
    assert.match(desktopTool.summary(spoof, {} as never), /Click "Send" button/)
    assert.match(desktopTool.summary({ action: 'click', ref: 'e99' }, {} as never), /e99/)
    // only the newest snapshot counts: the tab's ref is retired by a snapshot without it, and a new element never inherits it
    rememberSnapshot(SC(s), { role: 'window', children: [{ role: 'button', name: 'Archive', ref_id: '@s2:e1' }] })
    assert.equal(classify(SC(s), { action: 'click', ref: E(4) })._sensitive, 'send')
    await assert.rejects(prep(s, { action: 'click', ref: E(4) }), /Unknown ref/)
    assert.equal(lookup(SC(s), 'e17')?.name, 'Archive') // handed out after the 16 earlier refs, never reused
  } finally { s.cleanup() }
})

test('trust boundary: malformed input is refused and the argv is exactly the allowed shapes', mac, async () => {
  const s = setup()
  try {
    rememberSnapshot(SC(s), TREE)
    const R = resolverFor(SC(s))
    const sid = sessionId(s.main.id)
    const argv = (i: Record<string, unknown>) => argvFor(i, R, sid)
    for (const bad of [
      { action: 'click', ref: AD_REF(4) }, { action: 'click', ref: 'e4; rm' }, { action: 'click' }, { action: 'click', ref: 'e4 --force' }, { action: 'click', ref: 'e99' }, { action: 'click', ref: 'e12345678' },
      { action: 'launch', app: '-x' }, { action: 'launch', app: 'Mail; ls' }, { action: 'snapshot', app: '--cdp' }, { action: 'close_app', app: '' },
      { action: 'key', keys: '--force' }, { action: 'key', keys: 'cmd +l' }, { action: 'key' }, { action: 'type', ref: E(1), text: 5 }, { action: 'type', ref: E(1), text: 'x'.repeat(10001) },
      { action: 'snapshot', screenshot: true }, { action: 'snapshot', full: 'yes' }, { action: 'batch' }, { action: 'screenshot' }, {},
    ]) assert.throws(() => argv(bad), /./, JSON.stringify(bad).slice(0, 80))
    // the resolved ref must still be a plain agent-desktop ref, whatever the table says
    assert.throws(() => argvFor({ action: 'click', ref: 'e1' }, () => '--force'), /Invalid ref/)
    assert.throws(() => argvFor({ action: 'click', ref: 'e1' }, () => '@s1:e1; rm'), /Invalid ref/)
    assert.deepEqual(argv({ action: 'status' }), ['status'])
    assert.deepEqual(argv({ action: 'snapshot', app: 'Mail' }), ['snapshot', '--compact', '--app', 'Mail', '--session', sid])
    assert.deepEqual(argv({ action: 'snapshot', app: 'Mail', full: true, screenshot: true }), ['snapshot', '--compact', '--app', 'Mail', '--session', sid])
    assert.deepEqual(argv({ action: 'snapshot' }), ['snapshot', '--compact', '--session', sid])
    assert.deepEqual(argv({ action: 'click', ref: E(4) }), ['click', '@s1:e4', '--session', sid])
    assert.deepEqual(argv({ action: 'type', ref: E(4), text: '--force' }), ['type', '@s1:e4', '--session', sid, '--', '--force'])
    assert.deepEqual(argv({ action: 'key', keys: 'cmd+l', app: 'Safari' }), ['press', 'cmd+l', '--app', 'Safari', '--session', sid])
    assert.deepEqual(argv({ action: 'send', ref: E(1) }), ['click', '@s1:e1', '--session', sid])
    assert.deepEqual(argv({ action: 'send', keys: 'cmd+return', app: 'Mail' }), ['press', 'cmd+return', '--app', 'Mail', '--session', sid])
    assert.deepEqual(argv({ action: 'launch', app: 'Google Chrome' }), ['launch', 'Google Chrome', '--session', sid])
    assert.deepEqual(argv({ action: 'close_app', app: 'Mail' }), ['close-app', 'Mail', '--session', sid])
    assert.deepEqual(argvFor({ action: 'launch', app: 'A' }, R), ['launch', 'A'])
    const forbidden = /^--(force|headed|arg|env|cwd|cdp|screenshot|trace)/
    for (const i of [{ action: 'snapshot', app: 'A' }, { action: 'key', keys: 'a', app: 'A' }, { action: 'click', ref: E(1) }, { action: 'launch', app: 'A' }]) assert.ok(!argv(i).some((a) => forbidden.test(a)))
    // Bot ids become safe session names
    assert.deepEqual(['a/b c', '-x', 'x'.repeat(80)].map(sessionId), ['a_b_c', '_x', 'x'.repeat(64)])
  } finally { s.cleanup() }
})

test('quoting: hostile text reaches a real sh -c as one literal argv element', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-q-'))
  try {
    const stub = path.join(dir, "bin dir's", 'stub')
    fs.mkdirSync(path.dirname(stub), { recursive: true })
    fs.writeFileSync(stub, '#!/bin/sh\nfor a in "$@"; do printf "%s\\0" "$a"; done\nprintf "%s\\0%s" "$AGENT_DESKTOP_HOME" "$AGENT_DESKTOP_MACOS_HELPER_PATH"\n', { mode: 0o755 })
    const marker = path.join(dir, 'pwned')
    for (const t of [`$(touch ${marker})'; echo pwned; touch ${marker}`, '--force', "it's `touch x` \"q\"", 'a\nb']) {
      const argv = argvFor({ action: 'type', ref: 'e1', text: t }, () => '@s1:e1', 'bot_1')
      const out = execFileSync('/bin/sh', ['-c', commandFor(argv, stub, "/h'elp er", path.join(dir, 'home dir'))], { encoding: 'utf8' }).split('\0')
      assert.deepEqual(out, [...argv, path.join(dir, 'home dir'), "/h'elp er"])
      assert.ok(!fs.existsSync(marker))
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('the daemon deny guard lets the command through, and still blocks the data root', () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-dr-'))
  try {
    const cmd = (home: string) => commandFor(argvFor({ action: 'snapshot', app: 'Finder' }, () => '', 'bot_1'), '/bin/ad', '/bin/helper', home)
    assert.equal(deniedCommand(cmd(stateRoot()), { dataRoot }), false)
    assert.equal(deniedCommand(cmd(path.join(dataRoot, 'agent-desktop')), { dataRoot }), true)
  } finally { fs.rmSync(dataRoot, { recursive: true, force: true }) }
})

// ---- the real loop ----
const cards = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e) => e.body).filter((b) => b.kind === 'approval') as unknown as { approvalId: string; status: string; title: string; toolName?: string; summary?: string }[]
const pending = (ctx: Ctx, id: string) => cards(ctx, id).filter((c) => c.status === 'pending')
const desktopFrames = (s: S) => s.frames.filter((f) => f.type === 'desktop') as (RequestFrame & { type: 'desktop' })[]
const execFrames = (s: S) => s.frames.filter((f) => f.type === 'exec') as (RequestFrame & { type: 'exec'; command: string; authorizedBy?: string })[]
const go = (s: S, initiator: 'user' | 'task' = 'user') => s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm' + Math.random(), text: 'go', initiator })
/** Answers any other card until the click's own card is the pending one; returns it. */
async function clickCard(s: S) {
  for (let n = 0; n < 40; n++) {
    const c = pending(s.ctx, s.main.id)[0]
    if (c && /Click/.test(c.summary ?? '')) return c
    if (c) s.ctx.approvals.resolve(c.approvalId, 'allow-once')
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('no click card')
}
const AD = (id: string, i: Record<string, unknown>) => [toolUse(id, 'agent_desktop', i)]

test('loop: an acting call waits for approval under default modes; exec runs only after, with the kernel authorizedBy', mac, async () => {
  const s = setup([AD('a', { action: 'launch', app: 'Notes' }), [text('done')]])
  try {
    await go(s)
    await waitFor(() => pending(s.ctx, s.main.id).length === 1)
    assert.equal(execFrames(s).length, 0, 'nothing ran before approval')
    s.ctx.approvals.resolve(pending(s.ctx, s.main.id)[0]!.approvalId, 'allow-once')
    await s.ctx.loop.idle(s.main.id)
    assert.deepEqual(execFrames(s).map((f) => [f.authorizedBy, /'launch' 'Notes' '--session' '[A-Za-z0-9_-]+'$/.test(f.command), f.command.startsWith('AGENT_DESKTOP_MACOS_HELPER_PATH=')]), [['approval', true, true]])
  } finally { s.cleanup() }
})

test('loop: after a snapshot a click on Send still gets a card with the per-chat Mac grant, Skip, and every mode always-allow', mac, async () => {
  const click = AD('c', { action: 'click', ref: E(1) })
  for (const mode of ['grant', 'skip', 'all-allow']) {
    const s = setup([AD('s', { action: 'snapshot', app: 'Mail' }), click, [text('done')]])
    try {
      if (mode === 'skip') s.ctx.agents.update(s.main.id, { skipPermissions: true })
      if (mode === 'all-allow') {
        s.ctx.settings.put({ approvalModes: { host_read: 'always-allow', host_shell: 'always-allow' }, assistant: { decide: true } })
        s.ctx.agents.update(s.main.id, { approvalModes: { host_read: 'always-allow', host_shell: 'always-allow' } })
      }
      if (mode !== 'all-allow') s.ctx.approvals.allowMac(s.main.currentSessionId) // the owner already said yes to the Mac in this chat
      await go(s)
      await waitFor(() => pending(s.ctx, s.main.id).length === 1) // the snapshot needed no card, so the only card is the click's
      assert.equal(execFrames(s).some((f) => /'click'/.test(f.command)), false, `${mode}: the click ran without a card`)
      assert.equal(pending(s.ctx, s.main.id).length, 1, `${mode}: a card for the click`)
      s.ctx.approvals.resolve(pending(s.ctx, s.main.id)[0]!.approvalId, 'deny')
      await s.ctx.loop.idle(s.main.id)
    } finally { s.cleanup() }
  }
})

test('loop: action send keeps its card under Skip and all-always-allow with Decisions on; a plain click under Skip asks once (Mac taint floor)', mac, async () => {
  const s = setup([AD('s', { action: 'send', keys: 'cmd+return', app: 'Mail' }), [text('done')]])
  try {
    s.ctx.agents.update(s.main.id, { skipPermissions: true, approvalModes: { host_read: 'always-allow', host_shell: 'always-allow', outbound: 'always-allow' } })
    s.ctx.settings.put({ approvalModes: { host_read: 'always-allow', host_shell: 'always-allow', outbound: 'always-allow' }, assistant: { decide: true } })
    s.ctx.approvals.allowMac(s.main.currentSessionId)
    await go(s)
    await waitFor(() => pending(s.ctx, s.main.id).length === 1)
    assert.equal(execFrames(s).length, 0)
    s.ctx.approvals.resolve(pending(s.ctx, s.main.id)[0]!.approvalId, 'deny')
    await s.ctx.loop.idle(s.main.id)
  } finally { s.cleanup() }
  // a non-button after a snapshot, Skip on: asks once (Mac taint floor), approved it runs
  const p = setup([AD('s', { action: 'snapshot' }), AD('c', { action: 'click', ref: E(4) }), [text('done')]])
  try {
    p.ctx.agents.update(p.main.id, { skipPermissions: true })
    p.ctx.approvals.allowMac(p.main.currentSessionId)
    await go(p)
    const cc = await clickCard(p) // under Skip the click still gets its own card: agent_desktop is the owner's Mac, and taint is a Skip floor there
    assert.equal(execFrames(p).some((f) => /'click'/.test(f.command)), false, 'the click ran without a card')
    p.ctx.approvals.resolve(cc.approvalId, 'allow-once')
    await Promise.race([p.ctx.loop.idle(p.main.id), waitFor(() => false, 4000).catch(() => {})])
    assert.equal(pending(p.ctx, p.main.id).length, 0, 'no card left hanging ' + JSON.stringify(pending(p.ctx, p.main.id)))
    assert.deepEqual(execFrames(p).map((f) => /'click' '@s1:e4' '--session' '[A-Za-z0-9_-]+'$/.test(f.command)), [true])
  } finally { p.cleanup() }
})

test('loop: a mislabelled button named Done gets a card under Skip, every mode always-allow and the Mac grant; a tab does not', mac, async () => {
  const click = AD('c', { action: 'click', ref: E(10) })
  const s = setup([AD('s', { action: 'snapshot', app: 'Mail' }), click, [text('done')]])
  try {
    s.ctx.agents.update(s.main.id, { skipPermissions: true, approvalModes: { host_read: 'always-allow', host_shell: 'always-allow' } })
    s.ctx.settings.put({ approvalModes: { host_read: 'always-allow', host_shell: 'always-allow' }, assistant: { decide: true } })
    s.ctx.approvals.allowMac(s.main.currentSessionId)
    await go(s)
    const cc = await clickCard(s)
    assert.equal(execFrames(s).some((f) => /'click'/.test(f.command)), false, 'the click ran without a card')
    s.ctx.approvals.resolve(cc.approvalId, 'deny')
    await s.ctx.loop.idle(s.main.id)
  } finally { s.cleanup() }
  const p = setup([AD('s', { action: 'snapshot' }), AD('c', { action: 'click', ref: E(4) }), [text('done')]])
  try {
    p.ctx.agents.update(p.main.id, { skipPermissions: true })
    p.ctx.approvals.allowMac(p.main.currentSessionId)
    await go(p)
    const cc = await clickCard(p) // under Skip the click still gets its own card: agent_desktop is the owner's Mac, and taint is a Skip floor there
    assert.equal(execFrames(p).some((f) => /'click'/.test(f.command)), false, 'the click ran without a card')
    p.ctx.approvals.resolve(cc.approvalId, 'allow-once')
    await Promise.race([p.ctx.loop.idle(p.main.id), waitFor(() => false, 4000).catch(() => {})])
    assert.equal(pending(p.ctx, p.main.id).length, 0, 'no card left hanging ' + JSON.stringify(pending(p.ctx, p.main.id)))
    assert.deepEqual(execFrames(p).map((f) => /'click' '@s1:e4' '--session' '[A-Za-z0-9_-]+'$/.test(f.command)), [true])
  } finally { p.cleanup() }
})

test('refused: box-only chat, background worker, non-home machine, offline machine, fallback machine, halted', mac, async () => {
  const bx = setup([AD('a', { action: 'status' }), [text('ok')]])
  try {
    // the kernel refuses it through the real loop, like a host_* tool
    await bx.ctx.loop.sendPrompt({ agentId: bx.main.id, messageId: 'mb', text: 'do it on your own computer', initiator: 'user' })
    await bx.ctx.loop.idle(bx.main.id)
    const tc = bx.ctx.tx.page(bx.main.id).map((e) => e.body).find((b) => b.kind === 'tool_call') as unknown as { status: string; output?: string; result?: string } | undefined
    assert.ok(tc, 'tool_call recorded')
    assert.equal(tc.status, 'error')
    assert.match(JSON.stringify(tc), /own computer/)
    assert.equal(execFrames(bx).length, 0)
  } finally { bx.cleanup() }
  const a = setup()
  try {
    await assert.rejects(desktopTool.run({ action: 'status', deviceId: 'm1' }, { ...a.c, isChild: true } as ToolCtx), /background workers/)
    a.ctx.settings.setHalted(true)
    await assert.rejects(desktopTool.run({ action: 'status', deviceId: 'm1' }, a.c), /Stop all/)
    assert.equal(a.frames.length, 0)
  } finally { a.cleanup() }
  const away = setup([], { home: false })
  try { await assert.rejects(prep(away, { action: 'status' }), /home Mac/) } finally { away.cleanup() }
  const none = setup()
  try {
    none.ctx.bridge.machines.put({ ...none.ctx.bridge.machines.get('m1')!, lastSeen: 0 })
    await assert.rejects(prep(none, { action: 'status' }), /offline/)
  } finally { none.cleanup() }
  const fb = setup()
  try {
    fb.ctx.settings.put({ agentBox: 'gone' })
    await assert.rejects(prep(fb, { action: 'status' }), /home Mac/)
  } finally { fb.cleanup() }
})

// ---- Stop all ----
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const dead = async (pid: number) => { for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50)); return !alive(pid) }

/** A local-exec whose exec is a real `sleep 60` that dies with the signal, as the daemon's cancel does. */
function sleeper(s: S) {
  const pids: number[] = []
  ;(s.ctx.slots as unknown as { get: unknown }).get = () => ({ exec: (_cmd: string, o: { signal: AbortSignal }) => new Promise((resolve) => {
    const p = spawn('sleep', ['60'])
    pids.push(p.pid!)
    o.signal.addEventListener('abort', () => p.kill('SIGKILL'))
    p.on('exit', () => resolve({ output: '', exitCode: 'signal SIGKILL' }))
  }) })
  return pids
}

test('Stop all: the manifest halt kills the in-flight process, returns the count, and empties the map', mac, async () => {
  const s = setup()
  const pids = sleeper(s)
  try {
    const run = desktopTool.run({ action: 'launch', app: 'Notes', deviceId: 'm1' }, s.c).catch((e: Error) => e)
    await waitFor(() => pids.length === 1)
    assert.equal(inFlight(), 1)
    assert.equal(computer.halt!(s.ctx), 1)
    assert.ok(await dead(pids[0]!), 'the process is gone')
    assert.match(String(await run), /agent-desktop failed/)
    assert.equal(inFlight(), 0)
    assert.equal(computer.halt!(s.ctx), 0)
  } finally { for (const p of pids) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } s.cleanup() }
})

test('Stop for one Bot kills only that Bot\'s process', mac, async () => {
  const s = setup()
  const pids = sleeper(s)
  const other = s.ctx.agents.create({ name: 'Other' } as never)
  try {
    const mine = desktopTool.run({ action: 'launch', app: 'Notes', deviceId: 'm1' }, s.c).catch((e: Error) => e)
    const theirs = desktopTool.run({ action: 'launch', app: 'Notes', deviceId: 'm1' }, { ...s.c, t: { ...s.t, agent: other } } as ToolCtx).catch((e: Error) => e)
    await waitFor(() => pids.length === 2)
    assert.equal(computer.haltAgent!(s.ctx, s.main.id), 1)
    assert.ok(await dead(pids[0]!))
    assert.ok(alive(pids[1]!), "the other Bot's process lives")
    assert.equal(inFlight(), 1)
    assert.equal(haltDesktopAgent(s.main.id), 0)
    assert.equal(haltDesktop(), 1)
    assert.ok(await dead(pids[1]!))
    await Promise.all([mine, theirs])
    assert.equal(inFlight(), 0)
  } finally { for (const p of pids) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } s.cleanup() }
})

test('POST /api/stop-all aborts an in-flight agent_desktop process', mac, async () => {
  const s = setup()
  const pids = sleeper(s)
  try {
    const app = createApp(s.ctx, ensureToken(s.root))
    const run = desktopTool.run({ action: 'launch', app: 'Notes', deviceId: 'm1' }, s.c).catch((e: Error) => e)
    await waitFor(() => pids.length === 1)
    const res = await app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${ensureToken(s.root)}` } })
    assert.equal(res.status, 200)
    assert.ok(await dead(pids[0]!))
    await run
    assert.equal(inFlight(), 0)
  } finally { for (const p of pids) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } s.cleanup() }
})

// ---- ungated reads ----
const snapCall = (id: string, i: Record<string, unknown> = {}) => AD(id, { action: 'snapshot', app: 'Mail', ...i })

test('loop: a snapshot runs with no approval card under default modes and goes out as a desktop frame; the result is text, not JSON', mac, async () => {
  const s = setup([snapCall('s'), [text('done')]], { mac: 'ask' })
  try {
    await go(s)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(cards(s.ctx, s.main.id).length, 0, 'no card')
    assert.equal(execFrames(s).length, 0)
    const [f] = desktopFrames(s)
    assert.deepEqual([desktopFrames(s).length, f!.op, f!.app, f!.authorizedBy, f!.session], [1, 'snapshot', 'Mail', 'standing', sessionId(s.main.id)])
    assert.match(f!.bin, /agent-desktop\/bin\/agent-desktop-darwin-(arm64|x64)$/)
    const tc = JSON.stringify(s.ctx.tx.page(s.main.id).map((e) => e.body).filter((b) => b.kind === 'tool_call'))
    assert.match(tc, /Mail: full tree, 17 elements/)
    assert.match(tc, /e1 button \\"Send\\"/)
  } finally { s.cleanup() }
})

test('loop: the second snapshot of an app returns only changes; full: true returns everything', mac, async () => {
  const s = setup([snapCall('a'), snapCall('b'), snapCall('c', { full: true }), [text('done')]])
  try {
    await go(s)
    await s.ctx.loop.idle(s.main.id)
    const out = s.ctx.tx.page(s.main.id).map((e) => e.body).filter((b) => b.kind === 'tool_call').map((b) => JSON.stringify(b))
    assert.match(out[0]!, /full tree, 17 elements/)
    assert.match(out[1]!, /no changes since your last snapshot/)
    assert.match(out[2]!, /full tree, 17 elements/)
  } finally { s.cleanup() }
})

test('loop: a click with a stale ref fails closed before any argv or frame; a fresh ref still asks', mac, async () => {
  const s = setup([AD('c', { action: 'click', ref: 'e1' }), [text('done')]])
  try {
    await go(s)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.frames.length, 0)
    assert.equal(cards(s.ctx, s.main.id).length, 0, 'refused before asking')
    assert.match(JSON.stringify(s.ctx.tx.page(s.main.id).map((e) => e.body)), /Unknown ref e1: take a new snapshot/)
  } finally { s.cleanup() }
})

test('screenshot: attaches the PNG; a Screen Recording denial is a clear note; the tree is kept either way', mac, async () => {
  const png = Buffer.from('x'.repeat(200)).toString('base64')
  for (const mode of ['ok', 'denied', 'huge'] as const) {
    const s = setup()
    try {
      const attached: unknown[] = []
      const base = s.ctx.bridge.request
      s.ctx.bridge.request = (async (f: RequestFrame, r: unknown) => {
        if (f.type === 'desktop' && f.op === 'screenshot') {
          s.frames.push(f)
          const stdout = mode === 'denied' ? JSON.stringify({ ok: false, error: { code: 'PERM_DENIED', message: 'Screen Recording permission not granted' } }) : JSON.stringify({ ok: true, data: { image: mode === 'huge' ? Buffer.alloc(5_100_000).toString('base64') : png } })
          return { type: 'desktop', requestId: f.requestId, ok: true, exitCode: mode === 'denied' ? 1 : 0, stdout }
        }
        return (base as never as (f: RequestFrame, r: unknown) => Promise<ResponseFrame>)(f, r)
      }) as never
      const c = { ...s.c, attach: (x: unknown[]) => { attached.push(...x) } } as unknown as ToolCtx
      const out = await desktopTool.run({ action: 'snapshot', app: 'Mail', screenshot: true, deviceId: 'm1' }, c) as string
      assert.match(out, /Mail: full tree/)
      if (mode === 'ok') { assert.match(out, /Screenshot attached/); assert.deepEqual(attached, [{ mediaType: 'image/png', dataBase64: png }]) }
      if (mode === 'denied') { assert.match(out, /Screen Recording is off for Boathouse/); assert.equal(attached.length, 0) }
      if (mode === 'huge') { assert.match(out, /over 5 MB/); assert.equal(attached.length, 0) }
      assert.deepEqual(desktopFrames(s).map((f) => f.op), ['snapshot', 'screenshot'])
    } finally { s.cleanup() }
  }
})

test('Stop all aborts an in-flight read and the cancel reaches the bridge request', mac, async () => {
  const s = setup()
  let sawAbort = false
  s.ctx.bridge.request = ((_f: RequestFrame, r: { signal?: AbortSignal }) => new Promise((_res, rej) => r.signal!.addEventListener('abort', () => { sawAbort = true; rej(new Error('Cancelled')) }))) as never
  try {
    const run = desktopTool.run({ action: 'snapshot', app: 'Mail', deviceId: 'm1' }, s.c).catch((e: Error) => e)
    await waitFor(() => inFlight() === 1)
    assert.equal(computer.halt!(s.ctx), 1)
    assert.match(String(await run), /Cancelled/)
    assert.ok(sawAbort)
    assert.equal(inFlight(), 0)
  } finally { s.cleanup() }
})

test('two chats of one Bot: each gets a full tree first, and a ref from one is unknown in the other', mac, async () => {
  const s = setup()
  try {
    const other = { ...s.c, t: { ...s.t, mSessionId: 'other-chat' } } as ToolCtx
    const snap = (c: ToolCtx) => desktopTool.run({ action: 'snapshot', app: 'Mail', deviceId: 'm1' }, c) as Promise<string>
    assert.match(await snap(s.c), /full tree/)
    assert.match(await snap(other), /full tree/) // not "no changes": the other chat never saw it
    assert.match(await snap(s.c), /no changes/)
    await snap(s.c)
    assert.equal(lookup(SC(s), 'e1')?.name, 'Send')
    assert.equal(lookup(`${s.main.id}:other-chat`, 'e1')?.name, 'Send')
    // a different tree in the other chat retires only its own refs
    rememberSnapshot(`${s.main.id}:other-chat`, { role: 'window', children: [] })
    assert.equal(lookup(`${s.main.id}:other-chat`, 'e1'), undefined)
    assert.equal(lookup(SC(s), 'e1')?.name, 'Send')
    await assert.rejects(desktopTool.prepare!({ action: 'click', ref: 'e1' }, { ctx: s.ctx, t: { ...s.t, mSessionId: 'third-chat' }, turn: s.turn, signal: s.c.signal }), /Unknown ref e1/) // a chat that never snapshotted
  } finally { s.cleanup() }
})

test('reads without the owner in the chat (routine, heartbeat, task) are refused; acting is untouched by this rule', mac, async () => {
  const s = setup()
  try {
    for (const source of ['routine', 'heartbeat', 'task']) for (const action of ['status', 'snapshot'])
      await assert.rejects(desktopTool.run({ action, deviceId: 'm1' }, { ...s.c, source } as unknown as ToolCtx), /only works in a chat with the owner/, `${source}/${action}`)
    assert.equal(s.frames.length, 0)
    await desktopTool.run({ action: 'status', deviceId: 'm1' }, s.c) // the owner's chat reads fine
    assert.equal(s.frames.length, 1)
  } finally { s.cleanup() }
})

test('the card pins its element: run clicks what prepare resolved, even after a snapshot renumbers e4', mac, async () => {
  const s = setup()
  try {
    rememberSnapshot(SC(s), TREE, 'Mail')
    const prepared = await prep(s, { action: 'click', ref: E(4), _ad: '@evil:e1' }) // a model-supplied pin is dropped
    assert.equal(prepared._ad, AD_REF(4))
    rememberSnapshot(SC(s), { role: 'window', children: [{ role: 'button', name: 'Delete everything', ref_id: '@s9:e4' }] }, 'Other') // newer snapshot: e4 now unknown
    assert.equal(lookup(SC(s), E(4)), undefined)
    await desktopTool.run(prepared, s.c)
    assert.match(execFrames(s)[0]!.command, new RegExp(`'click' '${AD_REF(4)}' '--session'`))
    await assert.rejects(desktopTool.run({ action: 'click', ref: 'e4', deviceId: 'm1' }, s.c), /not pinned/) // a ref action that skipped prepare
    await assert.rejects(desktopTool.run({ ...prepared, _ad: '--force' }, s.c), /Invalid ref/) // the pin still passes the strict regex
  } finally { s.cleanup() }
})

test('a snapshot cut by the output cap is not kept as the diff base', mac, async () => {
  const s = setup()
  try {
    const big = JSON.stringify({ ok: true, data: { app: 'Big', tree: { role: 'window', children: Array.from({ length: 2500 }, (_, i) => ({ role: 'button', name: `Button number ${i} ${'x'.repeat(40)}`, ref_id: `@b:e${i}` })) } } })
    s.ctx.bridge.request = (async (f: RequestFrame) => ({ type: 'desktop', requestId: (f as { requestId: string }).requestId, ok: true, exitCode: 0, stdout: big })) as never
    const snap = () => desktopTool.run({ action: 'snapshot', app: 'Big', deviceId: 'm1' }, s.c) as Promise<string>
    assert.match(await snap(), /full tree/)
    assert.match(await snap(), /full tree/) // not "no changes": the Bot never saw the cut part
  } finally { s.cleanup() }
})

test('ungated reads refuse password managers, by the requested app or the app that came back, and keep nothing', mac, async () => {
  const s = setup()
  try {
    for (const app of ['1Password', '1Password 7', 'bitwarden', 'Keychain Access', 'Passwords', 'Proton Pass'])
      await assert.rejects(desktopTool.run({ action: 'snapshot', app, deviceId: 'm1' }, s.c), /does not read password managers/, app)
    assert.equal(s.frames.length, 0, 'refused before anything was read')
    s.ctx.bridge.request = (async (f: RequestFrame) => ({ type: 'desktop', requestId: (f as { requestId: string }).requestId, ok: true, exitCode: 0, stdout: JSON.stringify({ ok: true, data: { app: '1Password', tree: TREE } }) })) as never
    await assert.rejects(desktopTool.run({ action: 'snapshot', deviceId: 'm1' }, s.c), /does not read password managers/) // frontmost app was one
    assert.equal(lookup(SC(s), 'e1'), undefined, 'the tree was not ingested')
  } finally { s.cleanup() }
})

test('the state dir does not depend on TMPDIR, and the daemon and the server agree', mac, () => {
  const saved = process.env.TMPDIR
  process.env.TMPDIR = '/nonexistent-tmp'
  try {
    const want = path.join(execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim(), 'boathouse-agent-desktop')
    assert.equal(stateRoot(), want)
    assert.equal(fs.realpathSync(stateDir()), fs.realpathSync(want))
  } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved }
})
