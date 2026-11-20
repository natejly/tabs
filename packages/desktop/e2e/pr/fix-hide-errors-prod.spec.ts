import { expect, test } from '../fixtures'

const RAW = 'Model error (400): messages.0.content: invalid_request_error'
const PLAIN = 'Something went wrong. Try again.'

test('a raw provider error is a friendly sentence with Dev mode off and raw with it on', async ({ page }) => {
  // Electron file:// fetches aren't intercepted by page.route, so stub fetch in the page (only while this test's flag is set).
  await page.addInitScript((raw) => {
    const real = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const m = /\/api\/agents\/([^/]+)\/transcript/.exec(u)
      if (!m || !localStorage.getItem('pw-hide-errors')) return real(input, init)
      const entry = { seq: 1_000_000, updatedSeq: 1_000_000, entryId: 'err1', agentId: m[1], sessionId: new URL(u).searchParams.get('sessionId'), createdAt: Date.now(), body: { kind: 'error', message: raw, code: 'api_error' } }
      return Promise.resolve(new Response(JSON.stringify({ entries: [entry] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    }
  }, RAW)
  const open = async () => {
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 01')
    await page.keyboard.press('Enter')
    return page.locator('.error-entry')
  }
  await page.evaluate(() => localStorage.setItem('pw-hide-errors', '1'))

  const off = await open()
  await expect(off).toContainText(PLAIN)
  await expect(page.getByText(RAW)).toHaveCount(0)

  await page.evaluate(() => window.desktop.setDevMode(true))
  try {
    const on = await open()
    await expect(on).toContainText(PLAIN)
    await on.getByText('Details').click()
    await expect(on.locator('pre')).toContainText(RAW)
  } finally { await page.evaluate(() => window.desktop.setDevMode(false)) }
})
