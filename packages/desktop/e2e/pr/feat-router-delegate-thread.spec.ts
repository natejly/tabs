import { expect, test } from '../fixtures'

test('an @Bot request in the main chat runs in that Bot\'s own chat, marked Delegated, with links both ways', async ({ page }) => {
  const box = page.locator('.composer textarea')
  await expect(box).toBeVisible()
  await box.fill('@Bot 02 delegate-thread-test')
  await box.press('Enter')

  const open = page.getByRole('button', { name: 'Open in Bot 02' })
  await expect(open).toBeVisible({ timeout: 30_000 })
  await open.click()

  const log = page.getByRole('log', { name: 'Conversation' })
  await expect(log.getByText('Delegated by')).toBeVisible()
  await expect(log.locator('.assistant .md').filter({ hasText: 'delegate-thread-test' })).toBeVisible({ timeout: 30_000 })

  await log.getByRole('button', { name: 'View original' }).click()
  await expect(page.getByRole('log', { name: 'Conversation' }).getByText('@Bot 02 delegate-thread-test').first()).toBeVisible()
})
