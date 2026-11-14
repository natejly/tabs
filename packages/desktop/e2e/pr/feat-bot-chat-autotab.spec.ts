import { deleteBotsItCreates, expect, test } from '../fixtures'

deleteBotsItCreates()

test('a rail click opens the Bot\'s Main chat as a tab; a second click focuses it, no duplicate', async ({ page, env }) => {
  const r = await fetch(env.url + '/api/agents', { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Kite' }) })
  const bot = await r.json() as { id: string }
  const strip = page.locator('.wb-strip')
  const rail = page.locator('.rail').getByRole('button', { name: 'Kite', exact: true })
  const tabs = strip.getByRole('tab')
  const selected = strip.getByRole('tab', { selected: true })
  await rail.click()
  await expect(selected).toHaveCount(1)
  await expect(selected).toHaveAttribute('title', 'Kite') // a Main chat tab carries its Bot's name
  const id = await selected.locator('xpath=ancestor-or-self::*[@data-tab][1]').getAttribute('data-tab')
  expect(id).toMatch(/^thread:/)
  await expect(page.locator(`.wb-pane[data-tab="main:${bot.id}"]`)).toHaveCount(0) // a tab, not a bare pane
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click() // another Bot takes focus
  await expect(selected).not.toHaveAttribute('title', 'Kite')
  const n = await tabs.count()
  await rail.click()
  await expect(tabs).toHaveCount(n) // focused again, not duplicated
  await expect(selected.locator('xpath=ancestor-or-self::*[@data-tab][1]')).toHaveAttribute('data-tab', id!)
})
