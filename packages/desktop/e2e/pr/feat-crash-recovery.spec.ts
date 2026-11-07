import { test, expect, stubApi } from '../fixtures'

// Stubs GET /api/recovery in the renderer so the spec does not need an interrupted journal on the server.
const item = (id: string, title: string) => ({ id, kind: 'claude-code', title, agentName: 'Bot 01', detail: 'feat/x · worktree', interruptedAt: Date.now() - 120_000, status: 'interrupted' })

test('banner, panel rows, 409 inline error, Later, and the setting', async ({ page, boot }) => {
  let items = [item('r1', 'Refactor parser'), item('r2', 'Nightly digest')]
  let autoResume = 'ask'
  await stubApi(page, /^\/api\/recovery/, ({ method, path, body }) => {
    if (path.endsWith('/settings')) { if (method === 'PUT') autoResume = body.autoResume; return { json: { autoResume } } }
    const m = path.match(/\/api\/recovery\/([^/]+)\/(resume|dismiss)$/)
    if (m) {
      if (m[1] === 'r2' && m[2] === 'resume') return { status: 409, json: { error: 'still running, not resumed to avoid a duplicate' } }
      items = items.filter((i) => i.id !== m[1])
      return { json: { ok: true } }
    }
    return { json: { items, autoResume } }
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
  await stubApi(page, /^\/api\/recovery/, ({ method, path, body }) => {
    if (path.endsWith('/settings')) { if (method === 'PUT') autoResume = body.autoResume; return { json: { autoResume } } }
    return { json: { items: [item('r1', 'Refactor parser')], autoResume } }
  })
  await boot()
  const banner = page.locator('.recovery-banner')
  await expect(banner).toContainText('1 item was interrupted.')
  await banner.getByRole('button', { name: 'Later' }).click()
  await expect(banner).toHaveCount(0)

  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Autonomy settings')
  await page.getByRole('option', { name: /Autonomy settings/ }).click() // a phrase also offers "Start a task" first, so Enter would not open settings
  const sel = page.getByLabel('Resume interrupted work on launch')
  await expect(sel).toHaveValue('ask')
  await sel.selectOption('auto')
  await expect.poll(() => autoResume).toBe('auto')
})
