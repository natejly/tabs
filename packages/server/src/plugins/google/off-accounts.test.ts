import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { pickReadable } from './accounts.js'
import { accounts, sealRefresh } from './client.js'
import google from './index.js'

// Background collectors skip an account whose service is Off; a tool call naming that account still errors.
test('pickReadable drops accounts with the service Off; an explicit Off account still errors', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const mk = (id: string, calendar: 'off' | 'read') => accounts(ctx).put({ id, email: `${id}@x.co`, color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, perms: { gmail: 'read', calendar, drive: 'read' } })
    mk('a-school', 'off'); mk('b-home', 'read')
    assert.deepEqual(pickReadable(ctx, main.id, 'calendar').map((a) => a.id), ['b-home'])
    assert.equal(pickReadable(ctx, main.id, 'gmail').length, 2)
    const def = google.tools.find((t) => t.name === 'calendar_events')!
    await assert.rejects(def.run({ from: '2026-11-03', to: '2026-11-04', account: 'a-school@x.co' }, { ctx, t: { agent: { id: main.id } } } as never), /allows Off for Calendar/)
  } finally { cleanup() }
})
