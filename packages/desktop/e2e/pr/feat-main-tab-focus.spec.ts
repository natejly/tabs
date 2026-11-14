import { deleteBotsItCreates, expect, test } from '../fixtures'

deleteBotsItCreates()

test('Bot clicks open one Main tab and refocus it without duplicates', async ({ page, env }) => {
  const create = async (name: string) => (await fetch(env.url + '/api/agents', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })).json() as Promise<{ id: string }>
  await create('Kite')
  await create('Lark')
  const strip = page.locator('.wb-strip')
  const tabs = strip.getByRole('tab')
  const selected = strip.getByRole('tab', { selected: true })
  const kite = page.locator('.rail').getByRole('button', { name: 'Kite', exact: true })

  await kite.click()
  const mainId = await selected.locator('xpath=ancestor-or-self::*[@data-tab][1]').getAttribute('data-tab')
  const firstCount = await tabs.count()
  expect(mainId).toMatch(/^thread:/)

  await kite.click()
  await expect(tabs).toHaveCount(firstCount)
  await expect(selected.locator('xpath=ancestor-or-self::*[@data-tab][1]')).toHaveAttribute('data-tab', mainId!)

  await page.locator('.rail').getByRole('button', { name: 'Lark', exact: true }).click()
  const otherCount = await tabs.count()
  await kite.click()
  await expect(tabs).toHaveCount(otherCount)
  await expect(selected.locator('xpath=ancestor-or-self::*[@data-tab][1]')).toHaveAttribute('data-tab', mainId!)
})
