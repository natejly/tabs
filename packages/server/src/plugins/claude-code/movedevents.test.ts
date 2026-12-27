import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { seal } from '../../secrets.js'
import { Gate, init, installFake, newRec, setup } from './fakesdk.js'
import { mem } from './memory.js'
import { acceptContinue, ContinueBody, continueOnMachine } from './movecode.js'
import { stop } from './runner.js'
import { addEvent, events, sessions } from './store.js'

/** A linked computer that is a second set of stores behind a real address. `old`: a version that knows only the first fields. */
for (const old of [false, true]) test(`continue on another computer: ${old ? 'an older Tabs there still takes it, with the summary only' : 'the conversation and its taint arrive with the session'}`, async () => {
  const a = makeCtx(new FakeClaude([])), b = makeCtx(new FakeClaude([]))
  setup(a.ctx, a.root); setup(b.ctx, b.root)
  const fake = installFake([[init(), { wait: new Gate().promise }]]), level = mem.level
  mem.level = () => 50
  const bodies: Record<string, unknown>[] = []
  const srv = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => void (async () => {
      const send = (s: number, j: unknown) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)) }
      if (!req.url!.endsWith('/accept-continue')) return send(200, {})
      const j = JSON.parse(raw) as Record<string, unknown>
      bodies.push(j)
      if (old && ('events' in j || 'taint' in j || String(j.digest).length > 60_000)) return send(400, { message: 'Not a session handover' })
      try { send(200, await acceptContinue(b.ctx, ContinueBody.parse(j))) } catch (e) { send(409, { message: String(e) }) }
    })())
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const home = process.env.HOME, tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-home-'))
  process.env.HOME = tmpHome // a plain folder arrives beside the owner's projects
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-'))
  fs.writeFileSync(path.join(work, 'notes.txt'), 'hi')
  try {
    a.ctx.store<Record<string, unknown>>('claude_code_peers').put({ id: 'p1', name: 'Linux box', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, tokenSealed: seal(a.ctx.cfg.dataRoot, 'tok'), pairedAt: 1 } as never)
    const s = newRec(a.ctx.agents.ensureMain().id, work, { state: 'idle', live: false, vcs: 'none', title: 'Notes', tainted: true, taintSources: ['web'] } as never)
    sessions(a.ctx).put(s)
    addEvent(a.ctx, s.id, { kind: 'note', text: 'Owner: write the notes', from: 'owner' })
    addEvent(a.ctx, s.id, { kind: 'text', text: 'Notes written.' })
    const r = await continueOnMachine(a.ctx, s.id, { target: 'p1' }, 'owner')
    assert.equal(bodies.length, old ? 2 : 1)
    const there = sessions(b.ctx).get(r.id)!
    assert.ok(there.cwd.startsWith(path.join(fs.realpathSync(tmpHome), 'boathouse-projects') + path.sep) || there.cwd.startsWith(path.join(tmpHome, 'boathouse-projects') + path.sep), there.cwd)
    assert.equal(fs.readFileSync(path.join(there.cwd, 'notes.txt'), 'utf8'), 'hi')
    const rows = events(b.ctx, r.id, 0, 100)
    const texts = rows.flatMap((e) => ('text' in e ? [e.text] : []))
    const at = texts.findIndex((x) => x.startsWith('Continued from another computer'))
    assert.ok(at >= 0)
    if (old) assert.equal(texts.slice(0, at).includes('Notes written.'), false)
    else {
      assert.deepEqual(texts.slice(0, 2), ['Owner: write the notes', 'Notes written.'])
      assert.equal(there.tainted, true); assert.deepEqual(there.taintSources, ['web'])
    }
    assert.deepEqual(rows.map((e) => e.seq), [...rows.map((e) => e.seq)].sort((x, y) => x - y))
    await waitFor(() => !!fake.fakes[0]?.pushed[0])
    assert.match(String(fake.fakes[0]!.pushed[0]!.message.content), /Tabs handoff[\s\S]*Assistant: Notes written\./, 'the engine still gets the summary')
    assert.equal(sessions(a.ctx).get(s.id)!.continuedOn?.sessionId, r.id)
  } finally {
    for (const x of sessions(b.ctx).list()) await stop(b.ctx, x.id).catch(() => {})
    srv.close(); srv.closeAllConnections(); fake.restore(); mem.level = level
    if (home === undefined) delete process.env.HOME; else process.env.HOME = home
    fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(tmpHome, { recursive: true, force: true }); a.cleanup(); b.cleanup()
  }
})
