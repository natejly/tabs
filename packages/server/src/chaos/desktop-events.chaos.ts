// Runs the REAL desktop main-process SSE client (packages/desktop/src/main/events.ts) against a real server through the chaos proxy.
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Entry } from '@boathouse/protocol'
import { ChaosServer, waitUntil } from './harness.js'
import { ChaosProxy } from './proxy.js'

// events.ts pulls in electron, itself and through what it imports; outside Electron the package is just a path string, so stub it.
// The names are read from the main process's own imports: one missing name stops the whole file, and nothing else would say so.
const known: Record<string, string> = { app: '{ getAppPath: () => "/", on() {}, dock: undefined }', Notification: 'class { static isSupported() { return false } }', net: '{ online: true }', powerMonitor: '{ on() {} }', Menu: '{ getApplicationMenu: () => null }' }
const mainDir = fileURLToPath(new URL('../../../desktop/src/main', import.meta.url))
const names = new Set(Object.keys(known))
for (const f of readdirSync(mainDir, { recursive: true }) as string[]) {
  if (!f.endsWith('.ts')) continue
  for (const [, list] of readFileSync(join(mainDir, f), 'utf8').matchAll(/^import \{([^}]*)\} from 'electron'/gm)) for (const n of list!.split(',')) if (n.trim() && !n.trim().startsWith('type ')) names.add(n.trim().split(' as ')[0]!)
}
const stub = `${[...names].map((n) => `export const ${n} = ${known[n] ?? '{}'}`).join(';')}; export default { ${[...names].join(', ')} }`
const hook = `export async function resolve(spec, ctx, next) { return spec === 'electron' ? { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true } : next(spec, ctx) }`
register('data:text/javascript,' + encodeURIComponent(hook))

const s = new ChaosServer()
let proxy: ChaosProxy
let agentId = ''
const got: Entry[] = []
type Body = { streaming?: boolean; text?: string; replyTo?: string }
const reply = (id: string) => got.find((e) => e.body.kind === 'assistant_text' && (e.body as Body).replyTo === id && !(e.body as Body).streaming)
const send = (messageId: string, text: string) => s.api('POST', '/api/sendPrompt', { agentId, messageId, text })

before(async () => {
  process.env.BOATHOUSE_SSE_STALL_MS = '1500'
  await s.start()
  proxy = await new ChaosProxy(s.port).start()
  // The desktop reads its server from settings.json under its own data root: point it at the proxy as a "remote" server.
  const desk = join(s.root, 'desktop')
  mkdirSync(desk, { recursive: true })
  writeFileSync(join(desk, 'settings.json'), JSON.stringify({ remoteServer: { url: proxy.url, token: s.token } }))
  process.env.BOATHOUSE_DATA_ROOT = desk
  agentId = (await s.api('POST', '/api/agents', { name: 'Chaos' })).body.id
  const { startEvents } = await import('../../../desktop/src/main/events.js')
  startEvents((e) => { got.push(e) })
  await waitUntil(() => proxy.accepted > 0, 10_000, 'desktop client connected')
})
after(async () => { await proxy?.stop(); await s.cleanup(); process.exit(0) }) // events.ts loops forever; this is the only way to end it

describe('desktop main-process events client', () => {
  test('stream dropped: reconnects on its own and keeps delivering', { timeout: 40_000 }, async () => {
    const n = proxy.accepted
    proxy.drop()
    await waitUntil(() => proxy.accepted > n, 10_000, 'reconnect after drop')
    const id = `d1-${Date.now()}`
    await send(id, 'hello after a drop')
    await waitUntil(() => reply(id), 20_000, 'reply delivered after reconnect')
  })

  test('blackholed network (TCP open, no bytes): stall watchdog aborts and reconnects', { timeout: 40_000 }, async () => {
    const n = proxy.accepted
    proxy.blackhole(true)
    await waitUntil(() => proxy.accepted > n, 15_000, 'watchdog reconnect attempt into the blackhole')
    proxy.blackhole(false) // network back
    const id = `d2-${Date.now()}`
    await waitUntil(async () => (await send(id, 'hello after the blackhole')).status === 200, 5_000, 'send')
    await waitUntil(() => reply(id), 30_000, 'reply delivered after the network came back')
  })

  test('server unreachable then back: retries with backoff', { timeout: 40_000 }, async () => {
    proxy.refuse(true)
    await new Promise((r) => setTimeout(r, 2500))
    proxy.refuse(false)
    const id = `d3-${Date.now()}`
    await send(id, 'hello after refusal')
    await waitUntil(() => reply(id), 30_000, 'reply delivered after refusal ended')
  })

  test('a reconnect resumes where the stream stopped: nothing already seen comes again; an updated entry keeps one notification key', async () => {
    const { notificationFor } = await import('../../../desktop/src/main/logic.js')
    const dup = got.filter((e, i) => got.findIndex((x) => x.entryId === e.entryId && x.updatedSeq === e.updatedSeq) !== i)
    assert.ok(got.length > 0)
    assert.deepEqual(dup.map((e) => e.entryId), [], 'no entry was delivered twice')
    const fake = { ...got[0], body: { kind: 'task_event', event: 'finished', title: 'x', taskKind: 'subagent' } } as unknown as Entry
    const a = notificationFor(fake, 'Bot'), b = notificationFor({ ...fake, updatedSeq: 99 }, 'Bot')
    assert.ok(a, 'a finished task notifies')
    assert.equal(a.key, b?.key, 'an updated entry keeps one notification key')
  })
})
