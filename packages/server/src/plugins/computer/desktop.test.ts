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
import { argvFor, classify, commandFor, desktopTool, stateRoot, forgetSnapshots, haltDesktop, haltDesktopAgent, inFlight, rememberSnapshot } from './desktop.js'
import computer from './index.js'

const mac = process.platform === 'darwin' ? {} : { skip: 'agent_desktop is Mac-only' }
const TREE = { role: 'window', name: 'Mail', children: [
  { role: 'button', name: 'Send', ref_id: '@s1:e1' }, { role: 'button', name: 'Buy now', ref_id: '@s1:e2' }, { role: 'securetextfield', name: 'Field', ref_id: '@s1:e3' },
  { role: 'tab', name: 'Archive', ref_id: '@s1:e4' }, { role: 'button', name: '', ref_id: '@s1:e5' }, { role: 'textfield', name: 'Subject', ref_id: '@s1:e6' },
  { role: 'button', name: 'Done', ref_id: '@s1:e10' }, { role: 'button', name: 'OK', ref_id: '@s1:e11' }, { role: 'AXButton', name: 'Done', ref_id: '@s1:e12' },
  { role: 'splitbutton', name: 'Done', ref_id: '@s1:e13' }, { role: 'radiobutton', name: 'Done', ref_id: '@s1:e14' }, { role: 'checkbox', name: 'Done', ref_id: '@s1:e15' },
  { role: 'button', name: 'Sign in', ref_id: '@s1:e16' }, { role: 'button', name: 'Pay now', ref_id: '@s1:e17' }, { role: 'popupbutton', name: 'Done', ref_id: '@s1:e18' },
  { role: 'menubutton', name: 'Done', ref_id: '@s1:e19' },
] }
const SNAP = JSON.stringify({ ok: true, data: { tree: TREE } })

function setup(script: ConstructorParameters<typeof FakeClaude>[0] = [], o: { on?: boolean; home?: boolean; plugins?: string[]; mac?: 'ask' | 'always' } = {}) {
  forgetSnapshots()
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const { ctx } = m
  if (o.on !== false) ctx.settings.put({ plugins: { computer: { agentDesktop: true } } })
  const main = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: o.plugins ?? LEGACY_PLUGINS })
  if (o.home !== null as never) ctx.bridge.hello('m1', { label: 'Mac', localRoot: '/', supervised: false, localToolPermission: o.mac ?? 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, o.home !== false)
  const frames: RequestFrame[] = []
  // The daemon: records exec frames and answers like the real CLI (a snapshot envelope for snapshot, ok for the rest).
  ctx.bridge.request = (async (f: RequestFrame, r: { onFrame?: (x: ResponseFrame) => void }) => {
    frames.push(f)
    const cmd = f.type === 'exec' ? f.command : ''
    r.onFrame?.({ type: 'client', requestId: 'x', stream: 'stdout', chunk: cmd.includes(" 'snapshot' ") ? SNAP : '{"ok":true,"data":{"done":true}}' } as ResponseFrame)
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

test('surface: reads are host_read, acting and unknown actions host_shell', () => {
  const sf = (action: unknown) => toolSurface(desktopTool, { action })
  assert.deepEqual(['status', 'snapshot'].map(sf), ['host_read', 'host_read'])
  assert.deepEqual(['click', 'type', 'key', 'send', 'launch', 'close_app', 'batch', undefined, 'screenshot'].map(sf), Array(9).fill('host_shell'))
})

test('classification: the server computes _sensitive and _element and ignores what the model sent', mac, async () => {
  const s = setup()
  try {
    rememberSnapshot(s.main.id, TREE)
    const kind = async (i: Record<string, unknown>) => (await prep(s, i))._sensitive
    assert.equal(await kind({ action: 'send', keys: 'cmd+return' }), 'send')
    assert.equal(await kind({ action: 'click', ref: '@s1:e1' }), 'send') // "Send"
    assert.equal(await kind({ action: 'click', ref: '@s1:e2' }), 'payment') // "Buy now"
    assert.equal(await kind({ action: 'type', ref: '@s1:e3', text: 'x' }), 'login') // password field
    assert.equal(await kind({ action: 'key', keys: 'cmd+Return' }), 'send')
    assert.equal(await kind({ action: 'key', keys: 'KP_Enter' }), 'send')
    assert.equal(await kind({ action: 'type', ref: '@s1:e6', text: 'a\nb' }), 'send')
    assert.equal(await kind({ action: 'click', ref: '@s1:e9' }), 'send') // unknown ref fails closed
    assert.equal(await kind({ action: 'click', ref: '@s1:e5' }), 'send') // unnamed icon button
    assert.equal(await kind({ action: 'click', ref: '@s1:e4' }), undefined) // plain named non-button (tab)
    // labels are not trusted: any button role gets a card; pickers and non-buttons do not; login/payment names keep priority
    for (const r of ['e10', 'e11', 'e12', 'e13']) assert.equal(await kind({ action: 'click', ref: `@s1:${r}` }), 'send', r)
    for (const r of ['e14', 'e15', 'e18', 'e19']) assert.equal(await kind({ action: 'click', ref: `@s1:${r}` }), undefined, r)
    assert.equal(await kind({ action: 'click', ref: '@s1:e16' }), 'login')
    assert.equal(await kind({ action: 'click', ref: '@s1:e17' }), 'payment')
    assert.equal(await kind({ action: 'key', keys: 'ctrl+Return' }), 'send') // Enter in a form
    assert.equal(await kind({ action: 'type', ref: '@s1:e6', text: 'hello' }), undefined)
    assert.equal(await kind({ action: 'key', keys: 'cmd+l' }), 'send') // any non-navigation combo may send
    assert.equal(await kind({ action: 'key', keys: 'cmd+shift+d' }), 'send')
    for (const k of ['tab', 'shift+tab', 'Down']) assert.equal(await kind({ action: 'key', keys: k }), undefined, k)
    // spoofing: the model claims nothing is sensitive and names a harmless element, and picks its own device
    const spoof = await prep(s, { action: 'click', ref: '@s1:e1', _sensitive: undefined, _element: '"Archive" button', device: 'x', deviceId: 'evil' })
    assert.equal(spoof._sensitive, 'send')
    assert.equal(spoof._element, '"Send" button')
    assert.deepEqual([spoof.device, spoof.deviceId], ['Mac', 'm1'])
    assert.equal((await prep(s, { action: 'click', ref: '@s1:e4', _sensitive: 'send' }))._sensitive, undefined) // and a claimed flag is dropped too
    // the card shows the real element, or the raw ref when unresolved
    assert.match(desktopTool.summary(spoof, {} as never), /Click "Send" button/)
    assert.match(desktopTool.summary({ action: 'click', ref: '@s1:e9' }, {} as never), /@s1:e9/)
    // only the newest snapshot counts
    rememberSnapshot(s.main.id, { role: 'window', children: [{ role: 'button', name: 'Archive', ref_id: '@s2:e1' }] })
    assert.equal(classify(s.main.id, { action: 'click', ref: '@s1:e4' })._sensitive, 'send')
  } finally { s.cleanup() }
})

test('trust boundary: malformed input is refused and the argv is exactly the allowed shapes', () => {
  for (const bad of [
    { action: 'click', ref: 'e4' }, { action: 'click', ref: '@s1:e4; rm' }, { action: 'click' }, { action: 'click', ref: '@s1:e4 --force' },
    { action: 'launch', app: '-x' }, { action: 'launch', app: 'Mail; ls' }, { action: 'snapshot', app: '--cdp' }, { action: 'close_app', app: '' },
    { action: 'key', keys: '--force' }, { action: 'key', keys: 'cmd +l' }, { action: 'key' }, { action: 'type', ref: '@s1:e1', text: 5 }, { action: 'type', ref: '@s1:e1', text: 'x'.repeat(10001) },
    { action: 'batch' }, { action: 'screenshot' }, {},
  ]) assert.throws(() => argvFor(bad), /./, JSON.stringify(bad).slice(0, 80))
  assert.deepEqual(argvFor({ action: 'status' }), ['status'])
  assert.deepEqual(argvFor({ action: 'snapshot', app: 'Mail' }), ['snapshot', '--compact', '--app', 'Mail'])
  assert.deepEqual(argvFor({ action: 'snapshot' }), ['snapshot', '--compact'])
  assert.deepEqual(argvFor({ action: 'click', ref: '@s1:e4' }), ['click', '@s1:e4'])
  assert.deepEqual(argvFor({ action: 'type', ref: '@s1:e4', text: '--force' }), ['type', '@s1:e4', '--', '--force'])
  assert.deepEqual(argvFor({ action: 'key', keys: 'cmd+l', app: 'Safari' }), ['press', 'cmd+l', '--app', 'Safari'])
  assert.deepEqual(argvFor({ action: 'send', ref: '@s1:e1' }), ['click', '@s1:e1'])
  assert.deepEqual(argvFor({ action: 'send', keys: 'cmd+return', app: 'Mail' }), ['press', 'cmd+return', '--app', 'Mail'])
  assert.deepEqual(argvFor({ action: 'launch', app: 'Google Chrome' }), ['launch', 'Google Chrome'])
  assert.deepEqual(argvFor({ action: 'close_app', app: 'Mail' }), ['close-app', 'Mail'])
  const forbidden = /^--(force|headed|arg|env|cwd|cdp|screenshot|trace)/
  for (const i of [{ action: 'snapshot', app: 'A' }, { action: 'key', keys: 'a', app: 'A' }, { action: 'click', ref: '@a:e1' }, { action: 'launch', app: 'A' }]) assert.ok(!argvFor(i).some((a) => forbidden.test(a)))
})

test('quoting: hostile text reaches a real sh -c as one literal argv element', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-q-'))
  try {
    const stub = path.join(dir, "bin dir's", 'stub')
    fs.mkdirSync(path.dirname(stub), { recursive: true })
    fs.writeFileSync(stub, '#!/bin/sh\nfor a in "$@"; do printf "%s\\0" "$a"; done\nprintf "%s\\0%s" "$AGENT_DESKTOP_HOME" "$AGENT_DESKTOP_MACOS_HELPER_PATH"\n', { mode: 0o755 })
    const marker = path.join(dir, 'pwned')
    for (const t of [`$(touch ${marker})'; echo pwned; touch ${marker}`, '--force', "it's `touch x` \"q\"", 'a\nb']) {
      const argv = argvFor({ action: 'type', ref: '@s1:e1', text: t })
      const out = execFileSync('/bin/sh', ['-c', commandFor(argv, stub, "/h'elp er", path.join(dir, 'home dir'))], { encoding: 'utf8' }).split('\0')
      assert.deepEqual(out, [...argv, path.join(dir, 'home dir'), "/h'elp er"])
      assert.ok(!fs.existsSync(marker))
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('the daemon deny guard lets the command through, and still blocks the data root', () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-dr-'))
  try {
    const cmd = (home: string) => commandFor(argvFor({ action: 'snapshot', app: 'Finder' }), '/bin/ad', '/bin/helper', home)
    assert.equal(deniedCommand(cmd(stateRoot()), { dataRoot }), false)
    assert.equal(deniedCommand(cmd(path.join(dataRoot, 'agent-desktop')), { dataRoot }), true)
  } finally { fs.rmSync(dataRoot, { recursive: true, force: true }) }
})

// ---- the real loop ----
const cards = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e) => e.body).filter((b) => b.kind === 'approval') as unknown as { approvalId: string; status: string; title: string; toolName?: string; summary?: string }[]
const pending = (ctx: Ctx, id: string) => cards(ctx, id).filter((c) => c.status === 'pending')
const execFrames = (s: S) => s.frames.filter((f) => f.type === 'exec') as (RequestFrame & { type: 'exec'; command: string; authorizedBy?: string })[]
const go = (s: S, initiator: 'user' | 'task' = 'user') => s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm' + Math.random(), text: 'go', initiator })
/** Answers cards (the snapshot's read card may come first) until the click's own card is the pending one; returns it. */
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
    assert.deepEqual(execFrames(s).map((f) => [f.authorizedBy, /'launch' 'Notes'$/.test(f.command), f.command.startsWith('AGENT_DESKTOP_MACOS_HELPER_PATH=')]), [['approval', true, true]])
  } finally { s.cleanup() }
})

test('loop: after a snapshot a click on Send still gets a card with the per-chat Mac grant, Skip, and every mode always-allow', mac, async () => {
  const click = AD('c', { action: 'click', ref: '@s1:e1' })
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
      await waitFor(() => pending(s.ctx, s.main.id).length > 0 || execFrames(s).length > 1)
      // The snapshot may itself need the (first) read approval; answer cards until the click's card is the pending one.
      for (let n = 0; n < 4 && !execFrames(s).some((f) => /'click'/.test(f.command)); n++) {
        const p = pending(s.ctx, s.main.id)[0]
        if (!p) { await new Promise((r) => setTimeout(r, 50)); continue }
        if (/Click|Send/.test(JSON.stringify(s.ctx.tx.page(s.main.id).map((e) => e.body).filter((b) => b.kind === 'approval' && b.status === 'pending')))) break
        s.ctx.approvals.resolve(p.approvalId, 'allow-once')
        await new Promise((r) => setTimeout(r, 50))
      }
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
  const p = setup([AD('s', { action: 'snapshot' }), AD('c', { action: 'click', ref: '@s1:e4' }), [text('done')]])
  try {
    p.ctx.agents.update(p.main.id, { skipPermissions: true })
    p.ctx.approvals.allowMac(p.main.currentSessionId)
    await go(p)
    const cc = await clickCard(p) // under Skip the click still gets its own card: agent_desktop is the owner's Mac, and taint is a Skip floor there
    assert.equal(execFrames(p).some((f) => /'click'/.test(f.command)), false, 'the click ran without a card')
    p.ctx.approvals.resolve(cc.approvalId, 'allow-once')
    await Promise.race([p.ctx.loop.idle(p.main.id), waitFor(() => false, 4000).catch(() => {})])
    assert.equal(pending(p.ctx, p.main.id).length, 0, 'no card left hanging ' + JSON.stringify(pending(p.ctx, p.main.id)))
    assert.deepEqual(execFrames(p).map((f) => /'click' '@s1:e4'$/.test(f.command)), [false, true])
  } finally { p.cleanup() }
})

test('loop: a mislabelled button named Done gets a card under Skip, every mode always-allow and the Mac grant; a tab does not', mac, async () => {
  const click = AD('c', { action: 'click', ref: '@s1:e10' })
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
  const p = setup([AD('s', { action: 'snapshot' }), AD('c', { action: 'click', ref: '@s1:e4' }), [text('done')]])
  try {
    p.ctx.agents.update(p.main.id, { skipPermissions: true })
    p.ctx.approvals.allowMac(p.main.currentSessionId)
    await go(p)
    const cc = await clickCard(p) // under Skip the click still gets its own card: agent_desktop is the owner's Mac, and taint is a Skip floor there
    assert.equal(execFrames(p).some((f) => /'click'/.test(f.command)), false, 'the click ran without a card')
    p.ctx.approvals.resolve(cc.approvalId, 'allow-once')
    await Promise.race([p.ctx.loop.idle(p.main.id), waitFor(() => false, 4000).catch(() => {})])
    assert.equal(pending(p.ctx, p.main.id).length, 0, 'no card left hanging ' + JSON.stringify(pending(p.ctx, p.main.id)))
    assert.deepEqual(execFrames(p).map((f) => /'click' '@s1:e4'$/.test(f.command)), [false, true])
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
    const run = desktopTool.run({ action: 'status', deviceId: 'm1' }, s.c).catch((e: Error) => e)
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
    const mine = desktopTool.run({ action: 'status', deviceId: 'm1' }, s.c).catch((e: Error) => e)
    const theirs = desktopTool.run({ action: 'status', deviceId: 'm1' }, { ...s.c, t: { ...s.t, agent: other } } as ToolCtx).catch((e: Error) => e)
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
    const run = desktopTool.run({ action: 'status', deviceId: 'm1' }, s.c).catch((e: Error) => e)
    await waitFor(() => pids.length === 1)
    const res = await app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${ensureToken(s.root)}` } })
    assert.equal(res.status, 200)
    assert.ok(await dead(pids[0]!))
    await run
    assert.equal(inFlight(), 0)
  } finally { for (const p of pids) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } s.cleanup() }
})
