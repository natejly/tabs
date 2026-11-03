import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { accounts, sealRefresh } from './client.js'
import google from './index.js'

// An Off account is skipped for a read that names no account; naming it still errors as before.
test('calendar_events with no account moves past an Off default; an explicit Off account still errors', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const mk = (id: string, calendar: 'off' | 'read') => accounts(ctx).put({ id, email: `${id}@x.co`, color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, perms: { gmail: 'read', calendar, drive: 'read' } })
    mk('a-school', 'off'); mk('b-home', 'read') // a-school sorts first, so a read with no account lands on it
    const def = google.tools.find((t) => t.name === 'calendar_events')!
    const run = (input: Record<string, unknown>) => def.run({ from: '2026-11-03', to: '2026-11-04', ...input }, { ctx, t: { agent: { id: main.id } } } as never)
    await assert.rejects(run({ account: 'a-school@x.co' }), /allows Off for Calendar/)
    await assert.rejects(run({}), (e: Error) => !/allows Off/.test(e.message)) // reached b-home (fails later: no creds in the test)
  } finally { cleanup() }
})
