import { test, expect, boxOf } from './fixtures'
import { openSettingsPage } from './settingsNav'

// Regression: ISSUE-003 — `.list { margin: 0 }` cancelled the page column's `margin-inline: auto`, so a list placed directly in a page
// (Routines, Tasks) sat flush left, out of line with its title. Found by /qa on 2026-10-21
test('Routines: the list lines up with the page title', async ({ page, env, boot }) => {
  const r = await fetch(`${env.url}/api/routines`, {
    method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: env.throwaway, name: 'Digest', prompt: 'summarize', trigger: { kind: 'cron', cron: '0 9 * * *' } }),
  })
  expect(r.status).toBe(201)
  const { id } = await r.json() as { id: string }
  try {
    await boot()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Routines')
    const sec = page.locator('section.sec[aria-label="Routines"]') // Routines is a section of the Bots page now
    const title = sec.locator('.sec-title')
    const list = sec.locator('> ul.routine-cards').first() // RoutineCard list (6d567cb4) replaced ul.list
    await expect(list).toBeVisible()
    const t = await boxOf(title)
    const l = await boxOf(list)
    expect(Math.abs(l.x - t.x), 'list left edge matches the title').toBeLessThanOrEqual(1)
    await sec.getByRole('button', { name: 'Add routine' }).click() // Details has an Add routine above the settings' one
    await expect(page.getByRole('dialog', { name: 'Add routine' }).getByRole('form', { name: 'Add routine' })).toBeVisible() // Add routine is a dialog now (f87fc1721), so there is no page-flow form to line up
  } finally { await fetch(`${env.url}/api/routines/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${env.token}` } }) } // the worker's server is shared: other specs expect the Bot to have no routines
})
