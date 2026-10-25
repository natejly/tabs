import { test, expect, boxOf } from './fixtures'

// Regression: ISSUE-003 — `.list { margin: 0 }` cancelled the page column's `margin-inline: auto`, so a list placed directly in a page
// (Routines, Tasks) sat flush left, out of line with its title. Found by /qa on 2026-10-21
test('Routines: the list lines up with the page title', async ({ page, env, boot }) => {
  const r = await fetch(`${env.url}/api/routines`, {
    method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: env.throwaway, name: 'Digest', prompt: 'summarize', trigger: { kind: 'cron', cron: '0 9 * * *' } }),
  })
  expect(r.status).toBe(201)
  await boot()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dev = page.getByRole('switch', { name: 'Dev mode' }) // Routines is a Dev mode page since #138
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await page.locator('.set-nav').getByRole('tab', { name: 'Routines', exact: true }).click()
  const title = page.locator('.page-title', { hasText: 'Routines' })
  const list = page.locator('.page > ul.list').first()
  await expect(list).toBeVisible()
  const t = await boxOf(title)
  const l = await boxOf(list)
  expect(Math.abs(l.x - t.x), 'list left edge matches the title').toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Add routine' }).click()
  const form = await boxOf(page.getByRole('form', { name: 'Add routine' }))
  expect(Math.abs(form.x - t.x), 'the Add routine form lines up with the title too').toBeLessThanOrEqual(1)
})
