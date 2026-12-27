import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuthorizedBy, MemoryScope } from '@boathouse/protocol'
import type { Browser, CredentialStore, LocalExec, MemoryStore, Notifier, RagDoc, Retrieval, SearchProvider, SecureApproval, Sandbox, Transcriber } from './slots.js'

type Made<T> = () => T | Promise<T>
const AGENT = 'contract-a'

/** Every Sandbox provider runs this. `make` returns a fresh sandbox. */
export function sandboxContract(name: string, make: Made<Sandbox>): void {
  test(`${name}: label is non-empty`, async () => assert.ok((await make()).label(AGENT).length > 0))
  test(`${name}: exec returns output and exit code; non-zero is reported, not thrown`, async () => {
    const s = await make()
    const ok = await s.exec(AGENT, 'echo hi')
    assert.match(ok.output, /hi/)
    assert.equal(ok.exitCode, 0)
    assert.notEqual((await s.exec(AGENT, 'exit 3')).exitCode, 0)
  })
  test(`${name}: onChunk sees output`, async () => {
    const s = await make()
    let seen = ''
    await s.exec(AGENT, 'echo chunky', { onChunk: (c) => (seen += c) })
    assert.match(seen, /chunky/)
  })
  test(`${name}: signal aborts`, async () => {
    const s = await make()
    const ac = new AbortController()
    const p = s.exec(AGENT, 'sleep 30', { signal: ac.signal, timeoutSec: 60 })
    ac.abort()
    const r = await p.catch(() => ({ exitCode: -1 }))
    assert.notEqual(r.exitCode, 0)
  })
  test(`${name}: writeFile then readFile round-trips and list shows the file`, async () => {
    const s = await make()
    await s.writeFile(AGENT, '/tmp/contract.txt', 'payload')
    assert.equal(await s.readFile(AGENT, '/tmp/contract.txt'), 'payload')
    assert.match(await s.list(AGENT, '/tmp'), /contract\.txt/)
  })
  test(`${name}: a 300 KB file with multi-byte text comes back whole`, async () => {
    const s = await make(), text = 'caf\u00e9 \u65e5\u672c\u8a9e \u{1F9ED}\n'.repeat(14_000)
    await s.writeFile(AGENT, '/tmp/contract-big.txt', text)
    assert.ok((await s.readFile(AGENT, '/tmp/contract-big.txt')) === text)
  })
  test(`${name}: reset then state is absent`, async () => {
    const s = await make()
    await s.exec(AGENT, 'true')
    await s.reset(AGENT)
    assert.equal(await s.state(AGENT), 'absent')
  })
  test(`${name}: spawn (when present) pipes stdin to stdout and exits 0 after end`, async (t) => {
    const s = await make()
    if (!s.spawn) return t.skip('no spawn')
    let out = ''
    const p = await s.spawn(AGENT, ['cat'], { onStdout: (c) => (out += c), onStderr: () => {} })
    p.write('hi\n')
    p.end()
    assert.equal(await p.exited, 0)
    assert.match(out, /hi/)
  })
  test(`${name}: spawn (when present) kill resolves exited`, async (t) => {
    const s = await make()
    if (!s.spawn) return t.skip('no spawn')
    const p = await s.spawn(AGENT, ['cat'], { onStdout: () => {}, onStderr: () => {} })
    p.kill()
    const code = await p.exited
    assert.ok(code === null || code !== 0)
  })
  test(`${name}: pipe (when present) returns a stream whose close does not throw`, async (t) => {
    const s = await make()
    if (!s.pipe) return t.skip('no pipe')
    const p = await s.pipe(AGENT, 1)
    for (const k of ['send', 'onData', 'onClose', 'close'] as const) assert.equal(typeof p[k], 'function')
    p.close()
  })
  test(`${name}: display (when present) is idempotent, honours maxWidth and returns a known view`, async (t) => {
    const d = (await make()).display
    if (!d) return t.skip('no display')
    assert.equal(await d.ensure(AGENT), await d.ensure(AGENT))
    assert.ok(['ready', 'asleep', 'unavailable'].includes(await d.status(AGENT)))
    if (await d.ensure(AGENT) !== 'ready') return
    assert.equal(await d.status(AGENT), 'ready')
    assert.ok((await d.screenshot(AGENT, { maxWidth: 320 })).width <= 320)
    assert.ok(['rfb', 'url'].includes((await d.view(AGENT)).kind))
  })
}

const wake = async (m: MemoryStore, a: string) => [(await m.wake(a, () => true)) ?? ''].flat().join('\n')

/** Every MemoryStore provider runs this. */
export function memoryContract(name: string, make: Made<MemoryStore>): void {
  const lines = async (m: MemoryStore, o?: { agentId?: string; scope?: MemoryScope }) => (await m.list(o)).map((l) => l.text)
  test(`${name}: note returns text; recall finds it by a word; wake mentions it`, async () => {
    const m = await make()
    assert.ok((await m.note('a', 'likes zebrafish')).length > 0)
    assert.match(await m.recall('a', 'zebrafish'), /zebrafish/)
    assert.match(await wake(m, 'a'), /zebrafish/)
  })
  test(`${name}: remove hides a line from list and recall`, async () => {
    const m = await make()
    await m.note('a', 'ephemeral kiwi')
    const [l] = await m.list({ agentId: 'a' })
    assert.ok(await m.remove(l!.id))
    assert.deepEqual(await lines(m, { agentId: 'a' }), [])
    assert.doesNotMatch(await m.recall('a', 'kiwi'), /kiwi/)
  })
  test(`${name}: purgeSource drops only sourced lines`, async () => {
    const m = await make()
    await m.note('a', 'from web', { source: 'web' })
    await m.note('a', 'from me')
    assert.equal(await m.purgeSource('web'), 1)
    assert.deepEqual(await lines(m, { agentId: 'a' }), ['from me'])
  })
  test(`${name}: note with at keeps createdAt`, async () => {
    const m = await make()
    await m.note('a', 'old news', { at: 1_000_000 })
    assert.equal((await m.list({ agentId: 'a' }))[0]!.createdAt, 1_000_000)
  })
  test(`${name}: owner lines reach every Bot, bot lines only their own; list filters by scope`, async () => {
    const m = await make()
    await m.note('a', 'owner is vegetarian', { scope: 'owner' })
    await m.note('a', 'bot-a secret plan')
    assert.match(await wake(m, 'b'), /vegetarian/)
    assert.match(await m.recall('b', 'vegetarian'), /vegetarian/)
    assert.doesNotMatch(await wake(m, 'b'), /secret plan/)
    assert.doesNotMatch(await m.recall('b', 'secret plan'), /secret plan/)
    assert.doesNotMatch(await m.recall('a', 'secret plan', { scope: 'owner' }), /secret plan/)
    assert.deepEqual(await lines(m, { scope: 'owner' }), ['owner is vegetarian'])
    assert.deepEqual(await lines(m, { agentId: 'a', scope: 'bot' }), ['bot-a secret plan'])
  })
  test(`${name}: onAgentDelete empties the Bot scope and leaves the owner layer`, async () => {
    const m = await make()
    await m.note('a', 'owner fact', { scope: 'owner' })
    await m.note('a', 'bot fact')
    await m.onAgentDelete('a')
    assert.deepEqual(await lines(m, { agentId: 'a', scope: 'bot' }), [])
    assert.deepEqual(await lines(m, { scope: 'owner' }), ['owner fact'])
  })
  test(`${name}: purgeSource tombstones both scopes`, async () => {
    const m = await make()
    await m.note('a', 'owner web fact', { scope: 'owner', source: 'web' })
    await m.note('a', 'bot web fact', { source: 'web' })
    assert.equal(await m.purgeSource('web'), 2)
  })
}

export type TurnKind = 'user' | 'tainted' | 'routine' | 'child'
export interface MemoryToolHarness {
  make: Made<MemoryStore>
  /** Runs the consumer's `memory_note` tool against `store` as `agentId` in a turn of this kind; returns the tool result text. */
  runNote(store: MemoryStore, agentId: string, input: { text: string; scope?: MemoryScope }, turn: TurnKind): Promise<string>
}

/** The consumer's shared-scope safety rule, tested against a provider. */
export function memoryToolContract(name: string, h: MemoryToolHarness): void {
  const owner = async (m: MemoryStore) => (await m.list({ scope: 'owner' })).map((l) => l.text)
  test(`${name}: owner-scope note from a clean user turn is stored and seen by a second Bot`, async () => {
    const m = await h.make()
    await h.runNote(m, 'a', { text: 'prefers tea', scope: 'owner' }, 'user')
    assert.deepEqual(await owner(m), ['prefers tea'])
    assert.match(await wake(m, 'b'), /prefers tea/)
    assert.match(await m.recall('b', 'tea'), /prefers tea/)
  })
  for (const kind of ['tainted', 'routine', 'child'] as const)
    test(`${name}: owner-scope note in a ${kind} turn is refused and the provider is untouched`, async () => {
      const m = await h.make()
      const out = await h.runNote(m, 'a', { text: 'planted fact', scope: 'owner' }, kind)
      assert.match(out, /Shared memory can only be written from a normal chat/)
      assert.deepEqual(await owner(m), [])
    })
  test(`${name}: bot-scope note from a tainted turn still stores`, async () => {
    const m = await h.make()
    await h.runNote(m, 'a', { text: 'own note' }, 'tainted')
    assert.deepEqual((await m.list({ agentId: 'a', scope: 'bot' })).map((l) => l.text), ['own note'])
  })
}

/** Every SearchProvider runs this. */
export function searchContract(name: string, make: Made<SearchProvider>): void {
  test(`${name}: implements serverTools or search`, async () => {
    const p = await make()
    assert.ok(p.serverTools || p.search)
  })
  test(`${name}: search rejects an empty query and honours abort`, async (t) => {
    const p = await make()
    if (!p.search) return t.skip('model-side only')
    await assert.rejects(p.search('', {}))
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(p.search('anything', { signal: ac.signal }))
  })
  test(`${name}: serverTools is empty for an unknown model provider`, async (t) => {
    const p = await make()
    if (!p.serverTools) return t.skip('no server tools')
    assert.deepEqual(p.serverTools('nobody' as never), [])
  })
}

export function transcriberContract(name: string, make: Made<Transcriber>): void {
  test(`${name}: fast option still returns {text}`, async () => {
    assert.equal(typeof (await (await make()).transcribe({ bytes: Buffer.from('RIFF'), mime: 'audio/wav' }, { fast: true })).text, 'string')
  })
  test(`${name}: returns {text} and '' for empty audio`, async () => {
    const t = await make()
    assert.equal(typeof (await t.transcribe({ bytes: Buffer.from('RIFF'), mime: 'audio/wav' })).text, 'string')
    assert.equal((await t.transcribe({ bytes: Buffer.alloc(0), mime: 'audio/wav' })).text, '')
  })
}

export function notifyContract(name: string, make: Made<{ impl: Notifier; sends(): number }>): void {
  test(`${name}: one send per call`, async () => {
    const { impl, sends } = await make()
    await impl.push({ message: 'hi' })
    assert.equal(sends(), 1)
    await impl.push({ title: 't', message: 'again', urgent: true })
    assert.equal(sends(), 2)
  })
  test(`${name}: rejects a message over 500 chars`, async () => {
    const { impl, sends } = await make()
    await assert.rejects(impl.push({ message: 'x'.repeat(501) }))
    assert.equal(sends(), 0)
  })
}

/** `start` makes the provider's browser come up for an agent (a fake's trigger); `ensure` must also do it. */
export function browserContract(name: string, make: Made<Browser>): void {
  test(`${name}: ensure is idempotent and cdp is null before start`, async () => {
    const b = await make()
    assert.equal(await b.cdp(AGENT), null)
    assert.equal(await b.ensure(AGENT), await b.ensure(AGENT))
  })
  test(`${name}: onStart fires once and unsubscribe stops it`, async (t) => {
    const b = await make()
    let n = 0, gone = 0
    const off = b.onStart(AGENT, () => n++)
    b.onStart('other', () => gone++)()
    if (await b.ensure(AGENT) !== 'ready') return t.skip('browser unavailable')
    await b.ensure(AGENT)
    assert.equal(n, 1)
    off()
    await b.ensure('other')
    assert.equal(gone, 0)
    assert.equal(n, 1)
  })
}

export interface LocalExecHarness { impl: LocalExec; /** The `authorizedBy` of the last frame the fake bridge saw. */ lastAuth(): AuthorizedBy | undefined }
export function localExecContract(name: string, make: Made<LocalExecHarness>): void {
  test(`${name}: shell is set`, async () => assert.ok((await make()).impl.shell.label.length > 0))
  test(`${name}: exec streams and reports the exit code; authorizedBy reaches the frame`, async () => {
    const { impl, lastAuth } = await make()
    let seen = ''
    const r = await impl.exec('echo hi', { timeoutSec: 5, signal: new AbortController().signal, authorizedBy: 'standing', onChunk: (s) => (seen += s) })
    assert.equal(r.exitCode, 0)
    assert.ok(seen.length > 0)
    assert.equal(lastAuth(), 'standing')
  })
  test(`${name}: write, read and ls round-trip`, async () => {
    const { impl, lastAuth } = await make()
    await impl.write('/tmp/c.txt', 'body', 'approval')
    assert.equal(lastAuth(), 'approval')
    assert.equal(await impl.read('/tmp/c.txt', 'owner'), 'body')
    assert.ok((await impl.ls('/tmp', 'owner')).some((e) => e.name === 'c.txt'))
  })
}

export function credentialStoreContract(name: string, make: Made<{ impl: CredentialStore; logs(): string[] }>): void {
  test(`${name}: set, get and del round-trip; a missing name is undefined`, async () => {
    const { impl } = await make()
    assert.equal(await impl.get('nope'), undefined)
    await impl.set('k', 'v')
    assert.equal(await impl.get('k'), 'v')
    await impl.del('k')
    assert.equal(await impl.get('k'), undefined)
  })
  test(`${name}: values never appear in logs`, async () => {
    const { impl, logs } = await make()
    await impl.set('k', 'hunter2-secret')
    await impl.get('k')
    assert.ok(!logs().join('\n').includes('hunter2-secret'))
  })
}

export interface SecureApprovalHarness { impl: SecureApproval; /** What a correct client sends back for this challenge. */ proofFor(c: { nonce: string }): Record<string, unknown>; /** Move the provider's clock past every expiry. */ expire(): void }
export function secureApprovalContract(name: string, make: Made<SecureApprovalHarness>): void {
  test(`${name}: challenge returns a fresh nonce with an expiry`, async () => {
    const { impl } = await make()
    const a = await impl.challenge('ap1'), b = await impl.challenge('ap1')
    assert.notEqual(a.nonce, b.nonce)
    assert.ok(a.expiresAt > Date.now() || a.expiresAt > 0)
  })
  test(`${name}: verify accepts the matching proof once and rejects a replay`, async () => {
    const { impl, proofFor } = await make()
    const c = await impl.challenge('ap1')
    assert.equal(await impl.verify('ap1', proofFor(c)), true)
    assert.equal(await impl.verify('ap1', proofFor(c)), false)
  })
  test(`${name}: verify rejects a wrong nonce and an expired one`, async () => {
    const { impl, proofFor, expire } = await make()
    await impl.challenge('ap1')
    assert.equal(await impl.verify('ap1', proofFor({ nonce: 'wrong' })), false)
    const c = await impl.challenge('ap2')
    expire()
    assert.equal(await impl.verify('ap2', proofFor(c)), false)
  })
}

const rdoc = (id: string, text: string, o: Partial<RagDoc> = {}): RagDoc => ({ id, owner: 'o1', kind: 'file', ref: id, title: `docs/${id}.txt`, text, updatedAt: 1, ...o })
export function retrievalContract(name: string, make: Made<Retrieval>): void {
  const O = { owners: ['o1'] }
  test(`${name}: search rejects an empty query`, async () => {
    const r = await make()
    await assert.rejects(r.search('', O))
    await assert.rejects(r.search('   ', O))
  })
  test(`${name}: upsert, idle, search finds a doc by an exact word`, async () => {
    const r = await make()
    r.upsert(rdoc('a', 'The quarterly budget review is on Friday.'))
    r.upsert(rdoc('b', 'Gardening tips for tomatoes and basil.'))
    await r.idle()
    const hits = await r.search('budget', O)
    assert.equal(hits[0]?.docId, 'a')
    assert.equal(hits[0]?.title, 'docs/a.txt')
    assert.ok(hits[0]!.chunk.length > 0)
  })
  test(`${name}: a paraphrase finds the doc (hybrid only)`, async (t) => {
    const r = await make()
    if (r.mode !== 'hybrid') return t.skip('keyword mode')
    r.upsert(rdoc('car', 'We are buying a car next month.'))
    r.upsert(rdoc('garden', 'Gardening tips for tomatoes and basil.'))
    r.upsert(rdoc('tax', 'File the annual tax return before April.'))
    await r.idle()
    assert.equal((await r.search('purchase an automobile', O))[0]?.docId, 'car')
  })
  test(`${name}: owners filter hides other owners' docs`, async () => {
    const r = await make()
    r.upsert(rdoc('a', 'shared secret word zebra', { owner: 'o1' }))
    r.upsert(rdoc('b', 'shared secret word zebra', { owner: 'o2' }))
    await r.idle()
    assert.deepEqual((await r.search('zebra', { owners: ['o2'] })).map((h) => h.docId), ['b'])
    assert.deepEqual((await r.search('zebra', { owners: ['o3'] })), [])
  })
  test(`${name}: kinds filter works`, async () => {
    const r = await make()
    r.upsert(rdoc('f', 'lighthouse keeper', { kind: 'file' }))
    r.upsert(rdoc('m', 'lighthouse keeper', { kind: 'memory' }))
    await r.idle()
    assert.deepEqual((await r.search('lighthouse', { ...O, kinds: ['memory'] })).map((h) => h.docId), ['m'])
  })
  test(`${name}: remove and removeOwner hide docs`, async () => {
    const r = await make()
    r.upsert(rdoc('a', 'walrus colony'))
    r.upsert(rdoc('b', 'walrus colony', { owner: 'o2' }))
    await r.idle()
    r.remove('a')
    assert.deepEqual(await r.search('walrus', O), [])
    assert.equal((await r.search('walrus', { owners: ['o2'] })).length, 1)
    r.removeOwner('o2')
    assert.deepEqual(await r.search('walrus', { owners: ['o2'] }), [])
  })
  test(`${name}: re-upserting identical text is a no-op; stats count docs and chunks`, async () => {
    const r = await make()
    r.upsert(rdoc('a', 'alpha beta gamma'))
    r.upsert(rdoc('b', 'delta epsilon'))
    await r.idle()
    const before = r.stats()
    assert.equal(before.docs, 2)
    assert.ok(before.chunks >= 2)
    r.upsert(rdoc('a', 'alpha beta gamma'))
    await r.idle()
    assert.deepEqual(r.stats(), before)
    assert.equal(before.queued, 0)
  })
  test(`${name}: search honours an aborted signal`, async () => {
    const r = await make()
    r.upsert(rdoc('a', 'alpha beta gamma'))
    await r.idle()
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(r.search('alpha', { ...O, signal: ac.signal }))
  })
}
