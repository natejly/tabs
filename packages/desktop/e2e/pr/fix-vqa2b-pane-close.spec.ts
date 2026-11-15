import { expect, test } from '../fixtures'

// With a viewer tab the strip overflows a narrow pane and scrolls; the close button used to scroll with it and land over the tabs.
// QA 1113: obsolete since the viewer moved out of the Bot panel into a workbench tab: a viewer tab no longer lives in the Bot panel strip (viewers are workbench tab panes), so there is no overflowing viewer strip to measure.
test.fixme('side panel close button stays at the strip edge when the tabs overflow', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bot = await (await fetch(env.url + '/api/agents', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Pane Close' }) })).json() as { id: string }
  await fetch(env.url + '/api/files', { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, name: 'quarterly-planning-report.md', text: '# R' }) })
  await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click()
  await page.locator('.lib-rail .lib-row', { hasText: 'Pane Close' }).click()
  await page.locator('.lib-card-main', { hasText: 'quarterly-planning-report' }).first().click()
  await page.getByRole('dialog', { name: /Quick Look/ }).getByRole('button', { name: 'Open beside chat' }).click()
  const strip = page.locator('.pane-tabs')
  await expect(strip).toBeVisible()
  await page.evaluate(() => { const p = document.querySelector('.right-pane') as HTMLElement; p.style.setProperty('width', '300px', 'important') }) // a narrow pane, whatever the window size
  await strip.evaluate((e) => { e.scrollLeft = 0 })
  expect(await strip.evaluate((e) => e.scrollWidth > e.clientWidth), 'the strip overflows').toBe(true)
  const edge = async () => { const s = (await strip.boundingBox())!; const c = (await page.getByRole('button', { name: 'Hide details' }).boundingBox())!; return Math.round(s.x + s.width - (c.x + c.width)) }
  const before = await edge()
  await strip.evaluate((e) => { e.scrollLeft = e.scrollWidth })
  expect(Math.abs((await edge()) - before)).toBeLessThanOrEqual(2) // sub-pixel rounding of the strip border
  expect(before).toBeLessThanOrEqual(16)
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-pane-close.png' })
})
