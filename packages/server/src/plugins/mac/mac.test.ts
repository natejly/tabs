import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuthorizedBy, RequestFrame, ResponseFrame } from '@grokbot/protocol'
import { LEGACY_PLUGINS } from '../builtin.js'
import { localExecContract } from '../../slots.contract.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { addMac, FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { zshExec } from './exec.js'
import { hostTools } from './tools.js'

/** A daemon that answers every frame like the real one would, remembering the frames and who authorized the last one. */
function fakeDaemon() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const frames: RequestFrame[] = []
  const files = new Map<string, string>()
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
    if (f.type === 'upload') { files.set(f.path, Buffer.from(f.contentBase64, 'base64').toString()); return send({ type: 'file', requestId: id, path: f.path }) }
    throw new Error('unexpected frame')
  }) as never
  return { ctx, frames, cleanup, lastAuth: () => (frames.at(-1) as { authorizedBy?: AuthorizedBy }).authorizedBy }
}

localExecContract('zsh', () => { const d = fakeDaemon(); return { impl: zshExec(d.ctx), lastAuth: d.lastAuth } })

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

test('mac: the context line names the resolved shell, only when host_shell is a turn tool', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  addMac(ctx)
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  const sys = async () => (await buildSystem(ctx, agent, buildSnapshot(ctx, agent, { provider: 'anthropic' }))).map((b) => b.text).join('\n')
  assert.match(await sys(), /The owner's computer runs zsh on macOS; host_shell runs zsh -lc\. Paths look like \/Users\/…\./)
  cleanup()
})

test('mac: with no darwin daemon paired it is needs_connection and its tools are not in the snapshot', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  assert.deepEqual(ctx.plugins.status(ctx.plugins.get('mac')!), { state: 'needs_connection', hint: "Owner's computer: Not available on this platform: no computer of that kind is paired. Open the Boathouse desktop app on it" })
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
