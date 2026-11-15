import { mkdirSync } from 'node:fs'
import { deleteBotsItCreates, expect, setMainSize, test } from '../fixtures'

deleteBotsItCreates()
const OUT = process.env.VQA_OUT
const api = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)

test('the new-tab page stays inside the window at 760px (tiles go two across) and the pane does not scroll sideways', async ({ page, env }) => {
  const e = env as unknown as { url: string; token: string; app: any }
  const bot = await api(e, 'POST', '/api/agents', { name: 'Menu Fit' })
  for (let i = 0; i < 12; i++) { const t = await api(e, 'POST', `/api/agents/${bot.id}/threads`); await api(e, 'PATCH', `/api/agents/${bot.id}/threads/${t.id}`, { title: i === 11 ? 'A very long thread title that should be truncated nicely in the tab' : `Thread ${i + 1}` }) }
  await setMainSize(e.app, page, 760, 900)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Menu Fit', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Chat with Menu Fit' })).toBeVisible() // the click swaps the open Main chat (#828)
  await page.getByRole('button', { name: 'New tab' }).click()
  const menu = page.locator('.wb-nt-in')
  await expect(menu).toBeVisible()
  await page.waitForTimeout(400)
  const m = await menu.boundingBox()
  const vw = await page.evaluate(() => innerWidth)
  expect(m!.x).toBeGreaterThanOrEqual(0)
  expect(m!.x + m!.width).toBeLessThanOrEqual(vw)
  const shifted = await page.evaluate(() => Array.from(document.querySelectorAll('*')).filter((el) => el.scrollLeft > 0).length)
  expect(shifted).toBe(0)
  if (OUT) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: `${OUT}/tabs-more-760.png` }) }
})
