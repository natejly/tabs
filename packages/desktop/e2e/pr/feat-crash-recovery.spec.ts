import { test, expect } from '../fixtures'

// Stubs GET /api/recovery in the renderer so the spec does not need an interrupted journal on the server.
const item = (id: string, title: string) => ({ id, kind: 'claude-code', title, agentName: 'Bot 01', detail: 'feat/x · worktree', interruptedAt: Date.now() - 120_000, status: 'interrupted' })

test('banner, panel rows, 409 inline error, Later, and the setting', async ({ page, boot }) => {
  let items = [item('r1', 'Refactor parser'), item('r2', 'Nightly digest')]
  let autoResume = 'ask'
  await page.route('**/api/recovery**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/settings')) { if (req.method() === 'PUT') autoResume = req.postDataJSON().autoResume; return json({ autoResume }) }
    const m = url.pathname.match(/\/api\/recovery\/([^/]+)\/(resume|dismiss)$/)
    if (m) {
      if (m[1] === 'r2' && m[2] === 'resume') return json({ error: 'still running, not resumed to avoid a duplicate' }, 409)
      items = items.filter((i) => i.id !== m[1])
      return json({ ok: true })
    }
    return json({ items, autoResume })
  })
  await boot()

  const banner = page.locator('.recovery-banner')
  await expect(banner).toContainText('2 items were interrupted.')
  await banner.getByRole('button', { name: 'Review' }).click()
  const rows = page.locator('.recovery-row')
  await expect(rows).toHaveCount(2)

  await rows.nth(1).getByRole('button', { name: 'Resume' }).click()
  await expect(rows.nth(1)).toContainText('not resumed to avoid a duplicate')
  await rows.nth(0).getByRole('button', { name: 'Resume' }).click()
  await expect(rows).toHaveCount(1)
  await rows.nth(0).getByRole('button', { name: 'Dismiss' }).click()
  await expect(rows).toHaveCount(0)
  await expect(banner).toHaveCount(0)
})

test('Later hides the banner; autoResume select persists', async ({ page, boot }) => {
  let autoResume = 'ask'
  await page.route('**/api/recovery**', async (route) => {
    const req = route.request()
    const body = req.url().endsWith('/settings') ? (req.method() === 'PUT' && (autoResume = req.postDataJSON().autoResume), { autoResume }) : { items: [item('r1', 'Refactor parser')], autoResume }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
  })
  await boot()
  const banner = page.locator('.recovery-banner')
  await expect(banner).toContainText('1 item was interrupted.')
  await banner.getByRole('button', { name: 'Later' }).click()
  await expect(banner).toHaveCount(0)

  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('Autonomy settings')
  await page.keyboard.press('Enter')
  const sel = page.getByLabel('Resume interrupted work on launch')
  await expect(sel).toHaveValue('ask')
  await sel.selectOption('auto')
  await expect.poll(() => autoResume).toBe('auto')
})
