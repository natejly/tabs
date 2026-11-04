import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { INSTANT_COMMAND_KINDS, INSTANT_COMMAND_TARGETS } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { makeVoice } from './index.js'

function appAs(kind: string | undefined) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = new Hono()
  app.use('*', async (c, next) => { if (kind) (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
  makeVoice().routes!(app, ctx)
  const rows = () => ctx.audit.list({ kinds: ['instant_command'] })
  return { app, rows, cleanup }
}
const post = (app: Hono, body: unknown) => app.request('/api/voice/command-audit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })

test('command-audit: a non-owner is refused and nothing is written', async () => {
  for (const kind of [undefined, 'device', 'webhook']) {
    const x = appAs(kind)
    try {
      assert.equal((await post(x.app, { kind: 'media', target: 'mute' })).status, 403)
      assert.equal(x.rows().length, 0)
    } finally { x.cleanup() }
  }
})

test('command-audit: bad kind or target is a 400', async () => {
  const x = appAs('owner')
  try {
    for (const b of [{ kind: 'quit', target: 'x' }, { kind: 'media' }, { kind: 'media', target: '' }, { kind: 'media', target: 'a'.repeat(201) }, { kind: 'media', target: 'a\nb' }, { kind: 5, target: 'x' }, 'nope']) {
      assert.equal((await post(x.app, b)).status, 400, JSON.stringify(b))
    }
    assert.equal(x.rows().length, 0)
  } finally { x.cleanup() }
})

test('command-audit: a valid body writes one audit row and nothing else', async () => {
  const x = appAs('owner')
  try {
    const r = await post(x.app, { kind: 'search', target: 'duckduckgo', query: 'ignored extra field' })
    assert.equal(r.status, 200)
    const rows = x.rows()
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.kind, 'instant_command')
    assert.deepEqual(rows[0]!.data, { kind: 'search', target: 'duckduckgo' })
  } finally { x.cleanup() }
})

test('command-audit: every allowlisted kind/target pair is accepted and recorded', async () => {
  const x = appAs('owner')
  try {
    let n = 0
    for (const kind of INSTANT_COMMAND_KINDS) for (const target of INSTANT_COMMAND_TARGETS[kind]) {
      assert.equal((await post(x.app, { kind, target })).status, 200, `${kind}/${target}`)
      assert.deepEqual(x.rows()[0]!.data, { kind, target })
      n++
    }
    assert.equal(x.rows().length, n)
  } finally { x.cleanup() }
})

test('command-audit: targets outside the kind allowlist are a 400 and write no row', async () => {
  const x = appAs('owner')
  try {
    const bad: unknown[] = [
      { kind: 'search', target: 'https://evil' }, { kind: 'search', target: 'evil.com' },
      { kind: 'media', target: 'left' }, { kind: 'window', target: 'mute' }, { kind: 'open-app', target: 'com.apple.iCal' }, { kind: 'search', target: 'app' },
      { kind: 'media', target: '' }, { kind: 'media', target: 5 }, { kind: 'media', target: null }, { kind: 'media', target: ['mute'] }, { kind: 'media', target: { a: 1 } },
      { kind: 'media', target: '__proto__' }, { kind: 'window', target: 'constructor' }, { kind: 'media', target: 'toString' },
      { kind: '__proto__', target: 'mute' }, { kind: 'constructor', target: 'mute' },
      { kind: 'media', target: 'mute'.padEnd(500, 'x') },
    ]
    for (const b of bad) assert.equal((await post(x.app, b)).status, 400, JSON.stringify(b))
    assert.equal(x.rows().length, 0)
  } finally { x.cleanup() }
})
