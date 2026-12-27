import { readFileSync, writeFileSync } from 'node:fs'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'

// A steer acknowledgement (steerack) is not the Bot's answer: it sits under the still-waiting steer, which keeps saying it waits, and it makes no other reply look out of order. Send now on a message
// nothing holds any more is quiet. No row-wide time tooltip over the bubbles.
test.describe('stale queued steer', () => {
  test('a waiting steer keeps its ack under it, and a read steer is a normal bubble', async ({ page, env }) => {
    const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
    const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
    const at = Date.now() - 60_000
    const e = (seq: number, entryId: string, body: object) => ({ seq, updatedSeq: seq, entryId, agentId: env.throwaway, sessionId, createdAt: at + seq, body })
    const entries = [
      e(1, 'u1', { kind: 'user_message', text: 'find a seller on amazon', initiator: 'user' }),
      e(2, 'r1', { kind: 'assistant_text', text: 'Looking on Amazon now.', streaming: false }),
      e(3, 's1', { kind: 'user_message', text: 'look on ebay and lowball him', initiator: 'user', steering: true }),
      e(4, 'k1', { kind: 'assistant_text', text: 'Got it, finding the seller on eBay.', streaming: false, ack: true, replyTo: 's1' }),
      e(5, 'r2', { kind: 'assistant_text', text: 'Still comparing Amazon listings.', streaming: false, replyTo: 'u1' }),
      e(6, 's2', { kind: 'user_message', text: 'already read steer', initiator: 'user', steering: false, deliveredSeq: 6 }),
    ]
    await page.addInitScript(({ id, entries }) => {
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
        return orig(input, init)
      }
    }, { id: env.throwaway, entries })
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    const chat = page.locator(SHOWN_CHAT)
    const waiting = chat.locator('#entry-s1')
    await expect(waiting).toBeVisible()
    await expect(waiting.locator('.bubble.user.queued')).toHaveCount(1)
    // the ack renders right after its steer, below the Bot's later output
    const order = await chat.locator('[id^="entry-"]').evaluateAll((els) => els.map((x) => x.id.replace('entry-', '')))
    expect(order.indexOf('k1')).toBe(order.indexOf('s1') + 1)
    expect(order.indexOf('r2')).toBeLessThan(order.indexOf('s1'))
    // the running turn's reply still answers the first message in order: the acknowledged steer has no answer yet, so no quote line
    await expect(chat.locator('#entry-r2')).toBeVisible()
    await expect(chat.locator('.quote-line')).toHaveCount(0)
    // a steer the model read is a plain bubble: no Queued, no Send now
    const read = chat.locator('#entry-s2')
    await expect(read.locator('.bubble.user.queued')).toHaveCount(0)
    await expect(read.getByRole('button', { name: 'Send now' })).toHaveCount(0)
    // no native tooltip on the message rows (it covered the bubble text)
    for (const row of await chat.locator('[data-nav-msg]').all()) await expect(row).not.toHaveAttribute('title', /.+/)
    // Send now when no run holds the message any more: the server says so without an error, and the bubble leaves the waiting list with no alert
    await page.route('**/api/queued/**', (r) => r.fulfill({ json: { ok: true, waiting: false } }))
    await waiting.getByRole('button', { name: 'Send now' }).click()
    await expect(waiting.locator('.bubble.user')).toHaveCount(1)
    await expect(waiting.locator('.bubble.user.queued')).toHaveCount(0)
    await page.waitForTimeout(500)
    await expect(waiting.locator('.bubble.user.queued')).toHaveCount(0) // not brought back, as a refused one would be
    await expect(page.getByText('That message is no longer waiting')).toHaveCount(0)
  })

  test('two pages of a working Bot, its current tab not known yet: only the newest page card says Driving', async ({ page, env }) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'ffa9-slow': { match: 'ffa9 slow', steps: [{ tool: 'calendar_list', input: {}, holdMs: 40_000 }], final: 'ffa9 done' } }))
    const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const post = (path: string, body: object) => fetch(env.url + path, { method: 'POST', headers: h, body: JSON.stringify(body) })
    const id = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]).find((a) => a.name === 'Bot 09')!.id
    const tell = (channel: string, m: object) => env.app.evaluate(({ BrowserWindow }, a) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send(a.channel, a.m) }, { channel, m })
    try {
      await openBotChat(page, 'Bot 09')
      await post('/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'ffa9 slow go' })
      await expect(page.locator('.presence')).toBeVisible()
      const card = (key: string) => page.locator(`[data-testid="page-card"][data-page="${key}"]`)
      await tell('botweb:open', { key: 'ffa9old', agentId: id, url: `${env.url}/old` })
      await expect(card('ffa9old')).toHaveAttribute('data-state', 'driving')
      await tell('botweb:open', { key: 'ffa9new', agentId: id, url: `${env.url}/new` })
      await expect(card('ffa9new')).toHaveAttribute('data-state', 'driving')
      await expect(card('ffa9old')).not.toHaveAttribute('data-state', 'driving')
      await expect(page.locator('[data-testid="page-card"][data-state="driving"]')).toHaveCount(1)
    } finally {
      writeFileSync(env.fakeScript, before)
      await post('/api/interrupt', { agentId: id })
      for (const key of ['ffa9old', 'ffa9new']) await tell('botweb:close', { key })
    }
  })
})
