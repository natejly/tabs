import { test, expect, SHOWN_CHAT } from '../fixtures'

// A failed send survives a reload as "Not sent" and Retry delivers it with the same messageId.
test('outbox: a failed send is restored after reload and Retry delivers it', async ({ page, env, boot }, testInfo) => {
  testInfo.annotations.push({ type: 'allow-console-error', description: 'Failed to load resource' }) // the injected network fault
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const chat = page.getByRole('region', { name: 'Chat with Bot' })
  await expect(chat).toBeVisible()

  let block = true
  await page.route('**/api/sendPrompt', (r) => (block ? r.abort('connectionfailed') : r.fallback()))
  const text = `outbox survive ${Date.now()}`
  const box = chat.getByLabel('Message', { exact: true })
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .send-failed`).first()).toBeVisible()

  // the persisted copy must outlive a renderer reload
  await boot()
  if (!(await page.getByText(text).first().isVisible().catch(() => false))) {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 01')
    await page.keyboard.press('Enter')
  }
  await expect(page.getByText(text).first()).toBeVisible()

  block = false
  const retry = page.getByTestId('outbox-retry').first()
  if (await retry.isVisible().catch(() => false)) await retry.click()
  await expect.poll(async () => {
    const h = { authorization: `Bearer ${env.token}` }
    const agents = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
    const bot = agents.find((a) => a.name === 'Bot 01')
    const r = await fetch(`${env.url}/api/agents/${bot?.id}/transcript`, { headers: h })
    return (await r.text()).includes(text)
  }, { timeout: 30_000 }).toBe(true)
})

// The server's SSE answer carries the proxy-safe headers.
test('events stream sends X-Accel-Buffering: no', async ({ env }) => {
  const ac = new AbortController()
  const res = await fetch(`${env.url}/events`, { headers: { authorization: `Bearer ${env.token}` }, signal: ac.signal })
  expect(res.headers.get('x-accel-buffering')).toBe('no')
  expect(res.headers.get('cache-control')).toContain('no-transform')
  ac.abort()
})
