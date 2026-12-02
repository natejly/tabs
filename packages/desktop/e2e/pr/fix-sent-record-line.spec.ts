import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// A sent hold leaves one quiet "Sent to ... - subject" line (no icon); a cancelled one leaves nothing. SENT_SHOTS=<dir> drops a screenshot.
test('sent outbox hold shows a plain Sent line, cancelled shows nothing', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const mk = (n: number, body: object) => ({ seq: n, updatedSeq: n, entryId: `ob${n}`, agentId: env.throwaway, sessionId, createdAt: Date.now() + n, body: { kind: 'outbox', pluginId: 'google', dueAt: 0, summary: 'Email', ...body } })
  const entries = [
    mk(1, { id: 's', status: 'sent', to: ['Alex <alex@example.com>'], subject: 'Re: offsite plan', from: { email: 'me@example.com', color: 'blue' } }),
    mk(2, { id: 'c', status: 'cancelled', to: ['Casey <casey@example.com>'], subject: 'Never mind this one' }),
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
  const line = page.getByTestId('sent-record')
  await expect(line).toHaveText('Sent to Alex — Re: offsite plan')
  await expect(line.locator('svg, img')).toHaveCount(0)
  expect(await line.textContent()).not.toMatch(/[✓✔✅]/)
  await expect(page.getByText('Never mind this one')).toHaveCount(0)
  await expect(page.locator('.outbox-mail, .quiet-card.outbox')).toHaveCount(0)
  if (process.env.SENT_SHOTS) { mkdirSync(process.env.SENT_SHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.SENT_SHOTS, 'sent-record-line.png') }) }
})
