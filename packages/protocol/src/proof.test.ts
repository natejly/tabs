import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataRootId } from './dataroot.js'
import { LOCK_NOTE, serverAt, writeLockNote } from './datalock.js'
import { deviceProof, ownServerProof, provenAddress, smallJson, verifyDevice } from './proof.js'

const hmac = (key: string, text: string) => createHmac('sha256', key).update(text).digest('hex')
const sha = (t: string) => createHash('sha256').update(t).digest('hex')
const asFetch = (f: (u: URL) => Response) => (async (u: string) => f(new URL(u))) as unknown as typeof fetch

test('a server says with a proof that this device was removed there; anything else that says so is a stranger', async () => {
  const gone = (key: string, prefix = 'revoked:') => asFetch((u) => Response.json({ error: 'Unknown', revoked: hmac(key, prefix + u.searchParams.get('nonce')) }, { status: 404 }))
  assert.equal(await deviceProof('https://a', 'tok', gone(sha('tok'))), 'revoked')
  assert.equal(await verifyDevice('https://a', 'tok', gone(sha('tok'))), false)
  assert.equal(await deviceProof('https://a', 'tok', gone(sha('other'))), 'stranger')
  assert.equal(await deviceProof('https://a', 'tok', gone(sha('tok'), '')), 'stranger') // the live proof, sent under the other name
  assert.equal(await deviceProof('https://a', 'tok', asFetch(() => Response.json({ error: 'Unknown' }, { status: 404 }))), 'stranger')
})

test('bound: only a server that says it was asked at that very address, so nobody can pass its answer on', async () => {
  const real = (askedAt?: string) => asFetch((u) => { const n = u.searchParams.get('nonce')!; return Response.json({ proof: hmac(sha('t'), n), ...(askedAt ? { at: hmac(sha('t'), `at:${askedAt}:${n}`) } : {}) }) })
  const ask = (f: typeof fetch, bound: boolean) => deviceProof('http://100.64.0.2:4000', 't', f, 3000, bound)
  assert.deepEqual([await ask(real('100.64.0.2'), true), await ask(real('100.64.0.3'), true), await ask(real(), true)], ['proved', 'stranger', 'stranger'])
  assert.deepEqual([await ask(real('100.64.0.3'), false), await ask(real(), false)], ['proved', 'proved']) // behind a proxy, and a Tabs from before it
})

test('provenAddress: with no proof the token goes only to the address it was given at', async () => {
  const A = 'https://a', B = 'https://b', none = asFetch(() => Response.json({}, { status: 404 }))
  const at = (host: string) => asFetch((u) => (u.hostname === host ? Response.json({ proof: hmac(sha('t'), u.searchParams.get('nonce')!) }) : Response.json({}, { status: 404 })))
  assert.equal(await provenAddress([A, B], 't', undefined, at('b')), B)
  assert.equal(await provenAddress([A, B], 't', B, at('a')), A)
  assert.equal(await provenAddress([A, B], 't', undefined, none), A)
  assert.equal(await provenAddress([A, B], 't', `${A}/`, none), A)
  await assert.rejects(provenAddress([A, B], 't', B, none), /not sent/) // it proved itself once; what answers there now did not
  assert.equal(await provenAddress([A], 't', B, none), A)
  // "your owner removed this computer" is that server's own answer, at whichever address
  const says = (a: 'proof' | 'revoked' | undefined, b: 'proof' | 'revoked' | undefined) => asFetch((u) => { const k = u.hostname === 'a' ? a : b, n = u.searchParams.get('nonce')!; return k ? Response.json({ [k]: hmac(sha('t'), k === 'proof' ? n : `revoked:${n}`) }, { status: k === 'proof' ? 200 : 404 }) : Response.json({}, { status: 502 }) })
  for (const now of [undefined, B]) await assert.rejects(provenAddress([A, B], 't', now, says(undefined, 'revoked')), (e: { revoked?: boolean }) => e.revoked === true)
  assert.equal(await provenAddress([A, B], 't', B, says('revoked', 'proof')), B) // paired again there since
})

test('ownServerProof: it names this data folder, by any path its server wrote down, and holds the token in it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'proof-')), link = `${root}-link`, CLI = 'c'.repeat(40), U = 'http://localhost:4321'
  symlinkSync(root, link)
  const says = (id: string | undefined, key?: string) => asFetch((u) => Response.json({ ok: true, ...(id ? { dataRootId: id } : {}), ...(key ? { proof: hmac(key, `tabs-health:4321:${u.searchParams.get('proof')}`) } : {}) }))
  try {
    assert.equal(await ownServerProof(U, root, says(dataRootId(root), CLI)), 'stranger') // no cli.json: a server that can prove itself has one, so it is another computer's
    assert.equal(await ownServerProof(U, root, says(dataRootId(root))), 'unknown') // both from before the proof
    writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI }))
    assert.equal(await ownServerProof(U, root, says(dataRootId(root), CLI)), 'proved')
    assert.equal(await ownServerProof(U, root, says(dataRootId(link), CLI)), 'stranger') // the right key and another folder: a copy
    writeLockNote(link, 4321)
    assert.equal(await ownServerProof(U, root, says(dataRootId(link), CLI)), 'proved')
    assert.equal(await ownServerProof(U, link, says(dataRootId(link), CLI)), 'proved')
    assert.equal(await ownServerProof(U, root, says('elsewhere', CLI)), 'stranger')
    assert.equal(await ownServerProof(U, root, says(dataRootId(root), 'x'.repeat(40))), 'stranger')
    assert.equal(await ownServerProof(U, root, says(dataRootId(root))), 'unknown')
    assert.equal(await ownServerProof(U, root, says(undefined)), 'stranger') // any program with a /health
    assert.equal(await ownServerProof(U, root, asFetch(() => new Response('<!doctype html>'))), 'stranger')
    assert.equal(await ownServerProof(U, root, asFetch(() => new Response(null, { status: 302, headers: { location: '/login' } }))), 'stranger') // it holds the port
    assert.equal(await ownServerProof(U, root, asFetch(() => new Response('Bad Gateway', { status: 502 }))), 'down')
    assert.deepEqual(serverAt(root), { port: 4321, id: dataRootId(link) })
    const copy = mkdtempSync(join(tmpdir(), 'proof-copy-'))
    cpSync(root, copy, { recursive: true })
    assert.equal(serverAt(copy), undefined)
    for (const id of [dataRootId(root), dataRootId(link)]) assert.equal(await ownServerProof(U, copy, says(id, CLI)), 'stranger') // the copy brought the key and the note along: that is still the original's server
    rmSync(copy, { recursive: true, force: true })
    const path = JSON.stringify(realpathSync(root))
    for (const text of ['', '{}', `{"port":0,"id":"a","path":${path}}`, `{"port":70000,"id":"a","path":${path}}`, `{"port":4000,"path":${path}}`, '{"port":4000,"id":"a"}', 'null']) { writeFileSync(join(root, LOCK_NOTE), text); assert.equal(serverAt(root), undefined, text) }
  } finally { rmSync(link); rmSync(root, { recursive: true, force: true }) }
})

test('ownServerProof does not follow a redirect: what it leads to is not what holds the port', async () => {
  const root = mkdtempSync(join(tmpdir(), 'proof-r-'))
  let mode: RequestRedirect | undefined
  await ownServerProof('http://localhost:4321', root, (async (_u: string, i?: RequestInit) => { mode = i?.redirect; return new Response(null, { status: 302 }) }) as unknown as typeof fetch)
  assert.equal(mode, 'manual')
  rmSync(root, { recursive: true, force: true })
})

test('a small answer: a large one, one that never ends and one that is not JSON are nothing', async () => {
  assert.deepEqual(await smallJson(Response.json({ ok: true })), { ok: true })
  assert.equal(await smallJson(Response.json({ pad: 'x'.repeat(500) }), 100), null)
  assert.equal(await smallJson(new Response('<html>')), null)
  assert.equal(await smallJson(new Response(null)), null)
  let ended = false
  const slow = new ReadableStream<Uint8Array<ArrayBuffer>>({ start: (c) => c.enqueue(new TextEncoder().encode('{')), cancel: () => { ended = true } })
  const at = Date.now()
  assert.equal(await smallJson({ body: slow }, 100, 50), null)
  assert.ok(ended && Date.now() - at < 2000)
})
