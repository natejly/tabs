import { collectNotices } from '../../notices.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuthorizedBy, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { LEGACY_PLUGINS } from '../builtin.js'
import { localExecContract } from '../../slots.contract.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { addMac, FakeClaude, makeCtx } from '../../testutil.js'
import { readRaw } from '../../tools/range.js'
import { SHELL_FG_MAX_SEC, type ToolCtx } from '../../tools/types.js'
import { shExec, zshExec } from './exec.js'
import { hostTools } from './tools.js'

const UNDO_ID = '11111111-2222-3333-4444-555555555555'

/** A daemon that answers every frame like the real one would, remembering the frames and who authorized the last one. */
function fakeDaemon() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const frames: RequestFrame[] = []
  const files = new Map<string, string | Buffer>()
  ctx.bridge.request = (async (f: RequestFrame, o: { onFrame?: (r: ResponseFrame) => void }) => {
    frames.push(f)
    const id = f.requestId
    const send = (r: ResponseFrame) => (o.onFrame?.(r), r)
    if (f.type === 'exec') {
      send({ type: 'control', requestId: id, event: 'started' })
      send({ type: 'client', requestId: id, stream: 'stdout', chunk: 'hi\n' })
      return send({ type: 'control', requestId: id, event: 'exit', exitCode: 0 })
    }
    if (f.type === 'read') return files.has(f.path) ? send({ type: 'file', requestId: id, path: f.path, contentBase64: Buffer.from(files.get(f.path)!).toString('base64') }) : send({ type: 'file_error', requestId: id, message: 'ENOENT' })
    if (f.type === 'ls') return send({ type: 'file', requestId: id, path: f.path, entries: [...files.keys()].map((p) => ({ name: p.split('/').pop()!, type: 'file', size: 1 })) })
    if (f.type === 'upload') {
      files.set(f.path, Buffer.from(f.contentBase64, 'base64').toString())
      return send({ type: 'file', requestId: id, path: f.path, ...(f.path.endsWith('.big') ? { note: 'no undo: file too large' } : { undoId: UNDO_ID }) })
    }
    if (f.type === 'restore') return send(f.undoId === UNDO_ID ? { type: 'file', requestId: id, path: '', note: 'Restored the previous version of /x' } : { type: 'file_error', requestId: id, message: 'nope' })
    throw new Error('unexpected frame')
  }) as never
  return { ctx, frames, files, cleanup, lastAuth: () => (frames.at(-1) as { authorizedBy?: AuthorizedBy }).authorizedBy }
}

localExecContract('zsh', () => { const d = fakeDaemon(); return { impl: zshExec(d.ctx), lastAuth: d.lastAuth } })
localExecContract('sh', () => { const d = fakeDaemon(); return { impl: shExec(d.ctx), lastAuth: d.lastAuth } })

const tool = (name: string) => hostTools.find((t) => t.name === name)!

test('mac: host_shell description names no shell; the exec frame carries shell zsh', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  assert.ok(!/zsh|Mac\b/.test(tool('host_shell').description + JSON.stringify(tool('host_shell').properties)))
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  assert.match(await tool('host_shell').run({ command: 'echo hi' }, c), /^hi\n\n?\[exit code: 0\]$/)
  const f = d.frames[0]!
  assert.deepEqual([f.type, f.type === 'exec' && f.shell, f.type === 'exec' && f.authorizedBy], ['exec', 'zsh', 'approval'])
  d.cleanup()
})

test('mac: host_shell clamps timeoutSec under the loop tool deadline', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  await tool('host_shell').run({ command: 'sleep 900', timeoutSec: 3600 }, c)
  const f = d.frames[0]!
  assert.equal(f.type === 'exec' && f.timeoutSec, SHELL_FG_MAX_SEC)
  d.cleanup()
})

test('mac: the context line names the resolved shell, only when host_shell is a turn tool', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  addMac(ctx)
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  const sys = async () => (await buildSystem(ctx, agent, buildSnapshot(ctx, agent, { provider: 'anthropic' }))).map((b) => b.text).join('\n')
  assert.match(await sys(), /Your computers \(host_\* tools\):\n- [^\n]*: macOS, zsh, paths like \/Users\/…/)
  cleanup()
})

test('mac: the context lists every paired computer with its own shell and path style and marks the cloud one', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const hello = (id: string, platform: 'linux' | 'darwin', home: boolean) => ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform }, home)
  hello('srv', 'linux', true)
  hello('mac', 'darwin', false)
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  const sys = async () => (await buildSystem(ctx, agent, buildSnapshot(ctx, agent, { provider: 'anthropic' }))).map((b) => b.text).join('\n')
  const text = await sys()
  assert.match(text, /- srv: Linux, sh, paths like \/home\/…, cloud \(the server runs here\)/)
  assert.match(text, /- mac: macOS, zsh, paths like \/Users\/…\n/)
  assert.match(text, /pass its name as `machine`/)
  assert.doesNotMatch(text, /their Mac|your Mac/)
  ctx.settings.put({ agentBox: 'mac' }, 'owner')
  assert.match(await sys(), /"Run work on" setting for you: mac\./)
  cleanup()
})

test('mac: the exec frame carries sh when the box is a Linux machine', async () => {
  const d = fakeDaemon()
  d.ctx.bridge.hello('srv', { label: 'srv', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' }, true)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  await tool('host_shell').run({ command: 'echo hi', deviceId: 'srv' }, c)
  const f = d.frames[0]!
  assert.deepEqual([f.type, f.type === 'exec' && f.shell], ['exec', 'sh'])
  d.cleanup()
})

test('mac: with no darwin daemon paired it is needs_connection and its tools are not in the snapshot', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  assert.deepEqual(ctx.plugins.status(ctx.plugins.get('mac')!), { state: 'needs_connection', hint: "no computer of that kind is paired. Open the Tabs desktop app on it" })
  const snap = buildSnapshot(ctx, agent, { provider: 'anthropic' })
  assert.ok(!snap.defs.some((x) => x.name.startsWith('host_')))
  assert.ok(!(await buildSystem(ctx, agent, snap)).some((b) => b.text.includes("The owner's computer runs")))
  cleanup()
})

test('mac: a daemon dropping offline and back leaves the Bot\'s tools and system prompt byte-identical (no cache flap)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  addMac(ctx)
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  const bytes = async () => { const snap = buildSnapshot(ctx, agent, { provider: 'anthropic' }); return JSON.stringify([snap.params, await buildSystem(ctx, agent, snap)]) }
  const online = await bytes()
  ctx.bridge.machines.put({ ...ctx.bridge.machines.get('m1')!, lastSeen: 0 })
  assert.equal(ctx.bridge.listMachines()[0]!.online, false)
  assert.equal(await bytes(), online)
  addMac(ctx)
  assert.equal(await bytes(), online)
  cleanup()
})

test('mac: prepare routes host tools to the agent box, falls back with a notice, keeps secrets home', async () => {
  const d = fakeDaemon()
  const { ctx } = d
  const hello = (id: string, label: string, home = false) => ctx.bridge.hello(id, { label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, home)
  hello('home', 'Home Mac', true)
  hello('m2', 'Box Two')
  hello('m3', 'Box Three')
  const agent = ctx.agents.ensureMain()
  const seen: (string | undefined)[] = []
  const inner = ctx.bridge.request
  ctx.bridge.request = ((f: RequestFrame, o: { machineId?: string }) => (seen.push(o.machineId), (inner as Function).call(ctx.bridge, f, o))) as never
  const c = (a = agent) => ({ ctx, t: { agent: a, tAgentId: a.id, tSessionId: 's' }, turn: { quiet: false }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} }) as never as ToolCtx & Parameters<NonNullable<ReturnType<typeof tool>['prepare']>>[1]
  const prep = (i: Record<string, unknown>, a = agent) => tool('host_shell').prepare!(i, c(a))

  assert.deepEqual(await prep({ command: 'ls' }), { command: 'ls', device: 'Home Mac', deviceId: 'home' })

  ctx.settings.put({ agentBox: 'm2' }, 'owner')
  const p = await prep({ command: 'ls' })
  assert.deepEqual([p.device, p.deviceId], ['Box Two', 'm2'])
  await tool('host_shell').run(p, c())
  assert.deepEqual(seen, ['m2'])
  assert.equal((await prep({ command: 'ls' }, { ...agent, agentBox: 'm3' })).deviceId, 'm3') // per-Bot beats global

  await assert.rejects(prep({ command: 'curl -H {{vault:foo}} x' }), /Secrets are not allowed on Box Two\. Turn on "Can use saved secrets" for it in Settings > Serving > Paired devices\./)

  const heard = collectNotices(ctx.hub)
  ctx.bridge.machines.put({ ...ctx.bridge.machines.get('m2')!, lastSeen: 0 })
  const f = await prep({ command: 'ls' })
  assert.deepEqual([f.device, f.deviceId], ['Home Mac (agent box Box Two is offline)', 'home'])
  assert.ok(heard.some((t) => /Box Two is offline. Running on Home Mac instead/.test(t)))
  assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='agent_box_fallback'").get())
  d.cleanup()
})

test('mac: the secrets gate tests the per-machine flag, and a model-supplied deviceId cannot pick the target', async () => {
  const d = fakeDaemon()
  const { ctx } = d
  const hello = (id: string, label: string, home = false) => ctx.bridge.hello(id, { label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, home)
  hello('home', 'Home Mac', true)
  hello('m2', 'Box Two')
  hello('m3', 'Box Three')
  const agent = ctx.agents.ensureMain()
  const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: 's' }, turn: { quiet: false }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as never as ToolCtx & Parameters<NonNullable<ReturnType<typeof tool>['prepare']>>[1]
  const prep = (i: Record<string, unknown>) => tool('host_shell').prepare!(i, c)
  ctx.settings.put({ agentBox: 'm2' }, 'owner')
  const withSecret = { command: 'curl -H {{vault:x}} y' }
  await assert.rejects(prep(withSecret), /Box Two.*Paired devices/)
  ctx.bridge.setSecrets('m2', true)
  const ok = await prep(withSecret)
  assert.deepEqual([ok.device, ok.deviceId], ['Box Two', 'm2'])
  // m3 is untrusted: the model naming it (or trusted m2 while the box is m3) must not move the secret
  ctx.bridge.setSecrets('m2', false)
  ctx.bridge.setSecrets('m3', true)
  await assert.rejects(prep({ ...withSecret, deviceId: 'm3' }), /Box Two/) // box is m2 (untrusted); the model chose trusted m3
  const toTrusted = await prep({ command: 'ls', deviceId: 'm3' })
  assert.equal(toTrusted.deviceId, 'm2') // overwritten by the server
  d.cleanup()
})

test('mac: host_write_file reports the undo id, registers the inverse, and host_undo_write sends a restore frame', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const w = tool('host_write_file')
  const out = await w.run({ path: '/x', content: 'hi', deviceId: 'm1' }, c)
  assert.match(out, /^Wrote 2 characters to \/x\nUndo id: 11111111-2222-3333-4444-555555555555/)
  assert.deepEqual(w.undo!({ path: '/x', deviceId: 'm1' }, out, { ctx: d.ctx, t: { agent } } as never), { label: 'Restore the previous file', tool: 'host_undo_write', input: { undoId: UNDO_ID, machine: 'm1' } })
  assert.equal(await tool('host_undo_write').run({ undoId: UNDO_ID, deviceId: 'm1' }, c), 'Restored the previous version of /x')
  const f = d.frames.at(-1)!
  assert.deepEqual([f.type, f.type === 'restore' && f.undoId, f.type === 'restore' && f.authorizedBy], ['restore', UNDO_ID, 'approval'])
  await assert.rejects(tool('host_undo_write').run({ undoId: 'gone' }, c), /nope/)
  // too large: told plainly, and no inverse is offered
  const big = await w.run({ path: '/x.big', content: 'hi' }, c)
  assert.match(big, /\(no undo: file too large\)$/)
  assert.equal(w.undo!({ path: '/x.big' }, big, {} as never), undefined)
  assert.equal(w.undo!({ path: '/x' }, 'Wrote 2 characters to /x', {} as never), undefined)
  d.cleanup()
})

test('mac: host_write_file refuses text that still carries the reader\'s cut notice (a script wrote back what it read)', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const c = { ctx: d.ctx, t: { agent: d.ctx.agents.ensureMain() }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const read = readRaw('host_read_file', 'a line\n'.repeat(20_000), {})
  await assert.rejects(tool('host_write_file').run({ path: '/x', content: read.replace('a line', 'one'), deviceId: 'm1' }, c), /cut copy.*host_edit_file/s)
  assert.ok(!d.frames.some((f) => f.type === 'upload' || f.type === 'upload_chunk'), 'nothing was sent to the computer')
  d.cleanup()
})

test('mac: host_undo_write is gated like host_write_file', () => {
  for (const k of ['surface', 'gateWhenTainted'] as const) assert.equal(tool('host_undo_write')[k], tool('host_write_file')[k])
})

test('mac taint: a host_shell command that opens mail, messages or Downloads taints the turn; an ordinary one does not', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const run = async (command: string) => {
    const turn = { quiet: true, tainted: false, sources: new Set<string>(), source: 'user' }
    await tool('host_shell').run({ command }, { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {}, turn } as unknown as ToolCtx)
    return turn
  }
  for (const cmd of ['cat ~/Downloads/invoice.txt', 'sqlite3 ~/Library/Messages/chat.db "select text from message"', 'grep -r invoice ~/Library/Mail/V10', 'cat "$HOME/Desktop/forwarded.eml"']) {
    const t = await run(cmd)
    assert.equal(t.tainted, true, cmd)
    assert.ok(t.sources.has('mac'), cmd)
  }
  for (const cmd of ['ls ~/code && git status', 'echo hi']) assert.equal((await run(cmd)).tainted, false, cmd)
  d.cleanup()
})

test('mac: host_edit_file replaces once, refuses ambiguous or no-op edits, returns an Undo id, same gating as host_write_file', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const edit = tool('host_edit_file'), write = tool('host_write_file')
  assert.deepEqual([edit.surface, edit.gateWhenTainted, edit.undo === write.undo], [write.surface, write.gateWhenTainted, true])
  await write.run({ path: '/a.txt', content: 'one two\ntwo three\n' }, c)
  const out = await edit.run({ path: '/a.txt', old: 'three', new: '3' }, c)
  assert.match(out, /^Edited \/a\.txt: 1 replacement\nUndo id: /)
  assert.equal(edit.undo!({ path: '/a.txt' }, out, c as never)?.tool, 'host_undo_write')
  await assert.rejects(edit.run({ path: '/a.txt', old: 'two', new: '2' }, c), /matches 2 times.*surrounding context/)
  assert.match(await edit.run({ path: '/a.txt', old: 'two', new: '2', replace_all: true }, c), /: 2 replacements/)
  await assert.rejects(edit.run({ path: '/a.txt', old: '2', new: '2' }, c), /identical/)
  await assert.rejects(edit.run({ path: '/a.txt', old: 'nope', new: 'x' }, c), /not found/)
  assert.equal(await tool('host_read_file').run({ path: '/a.txt' }, c), 'one 2\n2 3\n')
  assert.match(edit.description, /read it again first/)
  d.cleanup()
})

test('mac: host_read_file from/to return a lines header and the slice; no range is unchanged', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  await tool('host_write_file').run({ path: '/r.txt', content: 'a\nb\nc\nd' }, c)
  assert.equal(await tool('host_read_file').run({ path: '/r.txt' }, c), 'a\nb\nc\nd')
  assert.equal(await tool('host_read_file').run({ path: '/r.txt', from: 2, to: 3 }, c), 'lines 2-3 of 4\nb\nc')
  d.files.set('/long.txt', Buffer.from('a line\n'.repeat(20_000)))
  await assert.rejects(tool('host_read_file').run({ path: '/long.txt', from: 1, to: 20_000 }, c), /lines 1-20000 of 20001 are 139999 characters.*from 1 to \d+/)
  await assert.rejects(tool('host_write_file').run({ path: '/long.txt', content: await tool('host_read_file').run({ path: '/long.txt', from: 1, to: 9 }, c) }, c), /part of a file.*host_edit_file/s)
  d.cleanup()
})

test('mac: host_edit_file refuses a file that is not UTF-8 text and leaves it untouched', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x78]) // "caf\xe9 x"
  d.files.set('/l.txt', latin1)
  await assert.rejects(tool('host_edit_file').run({ path: '/l.txt', old: 'x', new: 'y' }, c), /not UTF-8 text; use the shell/)
  d.files.set('/n.bin', Buffer.from([0x61, 0x00, 0x62]))
  await assert.rejects(tool('host_edit_file').run({ path: '/n.bin', old: 'a', new: 'y' }, c), /not UTF-8 text/)
  assert.deepEqual(d.files.get('/l.txt'), latin1)
  d.cleanup()
})

test('mac: host_read_file validates from/to like box_read_file', async () => {
  const d = fakeDaemon()
  addMac(d.ctx)
  const agent = d.ctx.agents.ensureMain()
  const c = { ctx: d.ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  d.files.set('/v.txt', 'a\nb\nc')
  const read = (i: Record<string, unknown>) => tool('host_read_file').run({ path: '/v.txt', ...i }, c)
  assert.equal(await read({ from: '2' }), 'lines 2-3 of 3\nb\nc')
  await assert.rejects(read({ from: 0 }), /from must be 1 or more/)
  await assert.rejects(read({ from: 3, to: 1 }), /is before from/)
  await assert.rejects(read({ from: 4 }), /the file has 3 lines/)
  d.cleanup()
})
