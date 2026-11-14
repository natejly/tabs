import { deleteBotsItCreates, expect, test } from '../fixtures'

deleteBotsItCreates()

test('split tabs sit together in the strip and ungroup when the split closes', async ({ page, env }, info) => {
  const names = ['Kite', 'Wren', 'Lark']
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  for (const name of names) {
    const bot = await (await fetch(env.url + '/api/agents', { method: 'POST', headers, body: JSON.stringify({ name }) })).json() as { id: string }
    // a rail click on a Bot whose thread list is still empty falls back to a bare pane (no tab), so wait for its Main thread first
    await expect.poll(async () => ((await (await fetch(`${env.url}/api/agents/${bot.id}/threads`, { headers })).json()) as unknown[]).length).toBeGreaterThan(0)
  }
  const strip = page.locator('.wb-strip')
  for (const name of names) { // one at a time: openMain fetches the thread list first, so overlapping clicks can open tabs out of order
    await page.locator('.rail').getByRole('button', { name, exact: true }).click()
    await expect(strip.getByRole('tab', { name })).toBeVisible()
  }
  const order = () => strip.locator('.wb-tab').evaluateAll((els) => els.map((e) => e.getAttribute('title') ?? e.querySelector('[role="tab"]')?.getAttribute('title') ?? ''))
  await expect(strip.getByRole('tab', { name: 'Kite' })).toBeVisible()
  await expect(strip.getByRole('tab', { name: 'Lark' })).toBeVisible()
  const before = (await order()).filter((n) => names.includes(n))
  expect(before).toEqual(names) // creation order, no group yet
  await expect(strip.locator('.wb-tab.grouped')).toHaveCount(0)

  // Lark is focused; split Kite (not adjacent) beside it
  await strip.getByRole('tab', { name: 'Kite' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open to the right' }).click()
  const grouped = strip.locator('.wb-tab.grouped')
  await expect(grouped).toHaveCount(2)
  const now = await order()
  const idx = await strip.locator('.wb-tab').evaluateAll((els) => els.flatMap((e, i) => (e.classList.contains('grouped') ? [i] : [])))
  expect(idx[1]! - idx[0]!).toBe(1) // adjacent
  expect(now.filter((n) => names.includes(n)).length).toBe(3)
  await expect(strip.locator('.wb-tab.grouped.g-join')).toHaveCount(1)

  if (info.project.name.startsWith('small')) return // narrow windows keep the layout but draw no panes, so there is no pane close button
  await page.locator('button.tile-close[aria-label="Close Kite"]').click({ force: true }) // close the pane, tab stays
  await expect(grouped).toHaveCount(0)
  expect((await order()).filter((n) => names.includes(n))).toEqual(names) // original order back
})
