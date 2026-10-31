import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { ChaosServer, waitUntil } from './harness.js'
import { ChaosProxy } from './proxy.js'
// The Chrome side panel's real merge/since logic (plain JS, no types).
// @ts-ignore
import { maxUpdatedSeq, mergeEntry } from '../../../../clients/browser-extension/panel-core.js'

const LONG = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ') // ~3s of fake streaming
const WANT = LONG.split(' ').length

const s = new ChaosServer()
let proxy: ChaosProxy
let agentId = ''
type Body = { streaming?: boolean; text?: string; replyTo?: string }

/** A bare-bones SSE client that behaves like the real ones: since = max updatedSeq seen, entries deduped by entryId (newest updatedSeq wins). */
class Client {
  entries = new Map<string, Entry>()
  panel: Entry[] = []
  opens = 0
  closed = 0
  private ac?: AbortController
  get maxSeq(): number { return Math.max(0, ...[...this.entries.values()].map((e) => e.updatedSeq)) }
  open(since = this.maxSeq): void {
    const ac = (this.ac = new AbortController())
    this.opens++
    void (async () => {
      try {
        const r = await fetch(`${proxy.url}/events?agentId=${agentId}&since=${since}`, { headers: { Authorization: `Bearer ${s.token}` }, signal: ac.signal })
        const dec = new TextDecoder()
        let buf = ''
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true })
          let i: number
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2)
            if (!block.includes('event: entry')) continue
            const line = block.split('\n').find((l) => l.startsWith('data:'))
            if (!line) continue
            const e = JSON.parse(line.slice(5)) as Entry
            this.panel = mergeEntry(this.panel, e)
            const old = this.entries.get(e.entryId)
            if (!old || e.updatedSeq > old.updatedSeq) this.entries.set(e.entryId, e)
          }
        }
      } catch { /* dropped */ }
      if (this.ac === ac) this.closed++
    })()
  }
  stop(): void { this.ac?.abort(); this.ac = undefined }
  reply(id: string): Entry | undefined { return [...this.entries.values()].find((e) => e.body.kind === 'assistant_text' && (e.body as Body).replyTo === id && !(e.body as Body).streaming) }
  streamed(id: string): Entry | undefined { return [...this.entries.values()].find((e) => e.body.kind === 'assistant_text' && (e.body as Body).replyTo === id) }
}

const send = (messageId: string, text: string) => s.api('POST', '/api/sendPrompt', { agentId, messageId, text })
const status = async () => (await s.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((x) => x.id === agentId)?.status
const transcript = async () => (await s.api<{ entries: Entry[] }>('GET', `/api/agents/${agentId}/transcript?limit=500`)).body.entries

/** Final state must match the server's transcript with exactly one user + one finished reply for `id`. */
async function assertConverged(c: Client, id: string): Promise<void> {
  await waitUntil(() => c.reply(id), 20_000, 'finished reply over SSE')
  const server = (await transcript()).filter((e) => e.body.kind === 'assistant_text' || e.body.kind === 'user_message')
  for (const e of server) assert.equal(c.entries.get(e.entryId)?.updatedSeq, e.updatedSeq, `client has the latest of ${e.entryId}`)
  assert.equal(maxUpdatedSeq(c.panel), c.maxSeq, 'extension since matches')
  assert.equal(c.panel.filter((e) => e.entryId === id || (e.body as Body).replyTo === id).length, 2, 'extension list: one user + one reply')
  assert.equal(c.panel.length, c.entries.size)
  const users = [...c.entries.values()].filter((e) => e.body.kind === 'user_message' && e.entryId === id)
  const replies = [...c.entries.values()].filter((e) => e.body.kind === 'assistant_text' && (e.body as Body).replyTo === id)
  assert.equal(users.length, 1, 'one user entry')
  assert.equal(replies.length, 1, 'one reply entry')
  const text = (replies[0].body as Body).text ?? ''
  assert.ok(text.includes('w0') && text.includes(`w${WANT - 1}`), `reply text complete: ${text.slice(-60)}`)
}

before(async () => {
  await s.start()
  proxy = await new ChaosProxy(s.port).start()
  agentId = (await s.api('POST', '/api/agents', { name: 'Chaos' })).body.id
  await waitUntil(async () => (await status()) === 'idle' && (await transcript()).some((e) => e.body.kind === 'assistant_text' && !(e.body as Body).streaming), 15_000, 'intro turn')
})
after(async () => { await proxy?.stop(); await s.cleanup() })

describe('SSE through a flaky network', () => {
  test('connection dropped mid-stream: resume with since, nothing lost or duplicated', { timeout: 60_000 }, async () => {
    const c = new Client()
    c.open(0)
    const id = `drop-${Date.now()}`
    assert.equal((await send(id, LONG)).status, 200)
    await waitUntil(() => c.streamed(id), 15_000, 'first streamed chunk')
    const seen = c.maxSeq
    proxy.drop()
    await waitUntil(() => c.closed > 0, 5_000, 'client noticed the drop')
    assert.notEqual(await status(), 'idle', 'turn still running server-side while the client is gone')
    c.open() // since = max updatedSeq seen
    await assertConverged(c, id)
    assert.ok(c.maxSeq > seen)
    c.stop()
  })

  test('drop several times in a row while streaming, refused in between', { timeout: 60_000 }, async () => {
    const c = new Client()
    c.open(0)
    const id = `flap-${Date.now()}`
    await send(id, LONG)
    await waitUntil(() => c.streamed(id), 15_000, 'first streamed chunk')
    for (let i = 0; i < 3; i++) {
      proxy.refuse(true)
      await new Promise((r) => setTimeout(r, 300))
      proxy.refuse(false)
      c.open()
      await new Promise((r) => setTimeout(r, 300))
      proxy.drop()
    }
    c.open()
    await assertConverged(c, id)
    c.stop()
  })

  test('server restarted while an SSE client is connected: reconnect works and replays the persisted turn', { timeout: 90_000 }, async () => {
    const c = new Client()
    c.open(0)
    const id = `restart-${Date.now()}`
    await send(id, 'before the restart')
    await waitUntil(() => c.reply(id), 15_000, 'reply before restart')
    const before = c.maxSeq
    await s.kill('SIGKILL')
    await waitUntil(() => c.closed > 0, 5_000, 'client noticed the server is gone')
    await s.start()
    c.open()
    const id2 = `after-${Date.now()}`
    await waitUntil(async () => (await status()) === 'idle', 20_000, 'idle after restart')
    assert.equal((await send(id2, 'after the restart')).status, 200)
    await waitUntil(() => c.reply(id2), 20_000, 'live reply on the reconnected stream')
    assert.ok(c.maxSeq > before)
    assert.equal([...c.entries.values()].filter((e) => e.entryId === id).length, 1, 'old user message not duplicated')
    c.stop()
  })
})
