import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../http.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { BUILTIN } from './builtin.js'
import { kvSet } from '../db.js'
import type { AppRow } from '@boathouse/protocol'

test('a stale disabledPlugins entry for an always-on plugin shows on in the Apps page, with the same counts as a clean list', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const rows = async () => (await (await app.request('/api/apps', { headers: H })).json()) as AppRow[]
    const always = BUILTIN.filter((m) => m.alwaysOn && !m.partOfCore).map((m) => m.id)
    const clean = await rows()
    // An older build left these in the stored list (put() now strips them).
    kvSet(ctx.db, 'settings', JSON.stringify({ ...ctx.settings.get(), disabledPlugins: always }))
    const stale = await rows()
    for (const id of always) {
      const r = stale.find((x) => x.id === id)
      if (r) assert.equal(r.enabledGlobally, true, `${id}: on, not "off for the whole app"`)
      assert.equal(ctx.plugins.isOff(id), false, `${id}: isOff`)
      assert.equal(ctx.plugins.offTest()(id), false, `${id}: offTest`)
    }
    assert.equal(stale.filter((r) => r.enabledGlobally).length, clean.filter((r) => r.enabledGlobally).length)
    assert.equal(stale.filter((r) => r.state === 'ready').length, clean.filter((r) => r.state === 'ready').length)
  } finally { cleanup() }
})

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }

test('an always-on plugin cannot be switched off through the API, settings or a stale disabledPlugins entry', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const always = BUILTIN.filter((m) => m.alwaysOn && !m.partOfCore)
    assert.ok(always.length >= 5, 'the built-ins declare always-on plugins')
    for (const m of always) {
      const r = await app.request(`/api/plugins/${m.id}/enabled`, { method: 'PUT', headers: H, body: JSON.stringify({ enabled: false }) })
      assert.equal(r.status, 400, `${m.id}: refused`)
      assert.ok(!ctx.settings.get().disabledPlugins.includes(m.id), `${m.id}: nothing written`)
      assert.equal((await app.request(`/api/plugins/${m.id}/enabled`, { method: 'PUT', headers: H, body: JSON.stringify({ enabled: true }) })).status, 200, `${m.id}: switching on is fine`)
      ctx.settings.put({ disabledPlugins: [m.id] }, 'owner') // the settings route path strips it too
      assert.deepEqual(ctx.settings.get().disabledPlugins, [], `${m.id}: put strips it`)
      assert.equal(ctx.plugins.isOff(m.id), false)
    }
    // a normal plugin still switches off and on
    const normal = BUILTIN.find((m) => !m.alwaysOn && !m.partOfCore && m.id !== 'core' && m.id !== 'packages')!
    assert.equal((await app.request(`/api/plugins/${normal.id}/enabled`, { method: 'PUT', headers: H, body: JSON.stringify({ enabled: false }) })).status, 200)
    assert.equal(ctx.plugins.isOff(normal.id), true)
  } finally { cleanup() }
})
