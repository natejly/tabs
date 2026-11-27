import { expect, test } from '../fixtures'
import { openLibraryTab } from '../library'

const SHOT = process.env.SHOT_PREFIX ?? 'after'
const CSV = 'Venue,Capacity,Price\nLakehouse,40,"1,200"\nMill Hall,60,900\n"Barn, The",25,450\n'

// A .csv opened beside the chat showed raw comma text, while its thumbnail was a table.
test('CSV in the side pane renders as a table, with a View source toggle', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bot = await (await fetch(env.url + '/api/agents', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Csv Bot' }) })).json() as { id: string }
  const r = await fetch(env.url + '/api/files', { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, name: 'venues.csv', text: CSV }) })
  expect(r.ok).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor() // the app reads the Bot list at load: the palette must know Csv Bot
  const grid = await openLibraryTab(page, 'Csv Bot')
  await grid.locator('.lib-card-main', { hasText: 'venues' }).first().click()
  await page.getByRole('dialog', { name: /Quick Look/ }).getByRole('button', { name: 'Open beside chat' }).click()
  const pane = page.getByRole('group', { name: /^Csv Bot (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last() // the file opens as a workbench tab pane (the Bot panel is gone)
  await expect(pane.locator('table.csv-table')).toBeVisible()
  await page.waitForTimeout(800)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-csv-pane.png` })
  const table = pane.locator('table.csv-table')
  await expect(table).toBeVisible()
  await expect(table.locator('th')).toHaveText(['Venue', 'Capacity', 'Price'])
  await expect(table.locator('tbody tr')).toHaveCount(3)
  await expect(table.getByRole('cell', { name: 'Barn, The' })).toBeVisible() // a quoted comma stays in its cell
  await pane.getByRole('button', { name: 'View source' }).click()
  await expect(pane.locator('pre.viewer-source')).toContainText('Lakehouse,40,"1,200"')
  await expect(table).toHaveCount(0)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-csv-pane-source.png` })
  await pane.getByRole('button', { name: 'View table' }).click()
  await expect(table).toBeVisible()
})
