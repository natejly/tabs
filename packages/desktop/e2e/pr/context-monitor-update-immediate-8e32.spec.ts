import { expect, test, deleteBotsItCreates } from '../fixtures'

/** After /clear the context report drops the pre-fresh request size at once (no wait for the next turn) and the ring follows. */
deleteBotsItCreates()

test('/clear resets the context size immediately', async ({ page, env }) => {
  test.setTimeout(120_000)
  const call = async (path: string, init?: RequestInit) => {
    const r = await fetch(env.url + path, { ...init, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' } })
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const bot = await call('/api/agents', { method: 'POST', body: JSON.stringify({ name: 'Ringo' }) })
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Ringo', exact: true }).click()
  const main = page.locator('.cs-chat')
  const composer = main.getByRole('textbox', { name: 'Message' })
  await composer.fill('hello there'); await composer.press('Enter')
  await expect.poll(async () => (await call(`/api/agents/${bot.id}/context`)).used, { timeout: 30_000 }).toBeGreaterThan(0)

  await composer.fill('/clear'); await composer.press('Enter')
  await expect.poll(async () => (await call(`/api/agents/${bot.id}/context`)).used, { timeout: 10_000 }).toBe(0)
  expect((await call(`/api/agents/${bot.id}/context`)).lastTurnAt).toBeNull()
  await expect(main.locator('.ctx-btn')).toHaveAttribute('aria-label', /^Context \d+% full$/)
})
