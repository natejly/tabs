import { expect, test } from '../fixtures'

test('conversation tree toggle is on the Context page', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true }).click()
  const tweaker = page.getByRole('switch', { name: 'Tweaker mode' })
  if (await tweaker.getAttribute('aria-checked') !== 'true') await tweaker.click()
  await page.locator('.set-nav').getByRole('tab', { name: 'Context', exact: true }).click()
  const sw = page.getByRole('switch', { name: 'Conversation tree' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await sw.click()
  const headers = { authorization: `Bearer ${env.token}` }
  await expect.poll(async () => {
    const s = await (await fetch(`${env.url}/api/settings`, { headers })).json() as { loop: { ctxtree: boolean } }
    return s.loop.ctxtree
  }).toBe(true)
})
