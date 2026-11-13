import { expect, test } from '../fixtures'

// With enough viewer tabs the strip scrolls; the close button used to scroll with it and land over the tabs.
test('side panel close button stays at the strip edge when the tabs overflow', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bot = await (await fetch(env.url + '/api/agents', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Pane Close' }) })).json() as { id: string }
  for (const n of ['alpha-report.md', 'bravo-report.md', 'charlie-report.md']) await fetch(env.url + '/api/files', { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, name: n, text: '# ' + n }) })
  await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click()
  await page.locator('.lib-rail .lib-row', { hasText: 'Pane Close' }).click()
  for (const n of ['alpha-report', 'bravo-report', 'charlie-report']) {
    await page.locator('.lib-card-main', { hasText: n }).first().click()
    await page.getByRole('dialog', { name: /Quick Look/ }).getByRole('button', { name: 'Open beside chat' }).click()
    await page.locator('.lib-card-main').first().waitFor({ state: 'detached' }).catch(() => {})
    await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click().catch(() => {})
  }
  const strip = page.locator('.pane-tabs')
  await expect(strip).toBeVisible()
  await strip.evaluate((e) => { e.scrollLeft = 0 })
  expect(await strip.evaluate((e) => e.scrollWidth > e.clientWidth), 'the strip overflows').toBe(true)
  const edge = async () => { const s = (await strip.boundingBox())!; const c = (await page.getByRole('button', { name: 'Hide details' }).boundingBox())!; return Math.round(s.x + s.width - (c.x + c.width)) }
  const before = await edge()
  await strip.evaluate((e) => { e.scrollLeft = e.scrollWidth })
  expect(await edge()).toBe(before)
  expect(before).toBeLessThanOrEqual(16)
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-pane-close.png' })
})
