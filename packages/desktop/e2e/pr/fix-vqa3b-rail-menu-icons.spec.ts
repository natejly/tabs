import { expect, test } from '../fixtures'

const SHOT = process.env.SHOT_PREFIX ?? 'after'
// The Bot context menu drew Details and Mark as unread with the same (i) icon, and Archive and Delete with the same X.
test('rail Bot menu: every item has its own icon', async ({ page }) => {
  await page.locator('.rail-bot').nth(2).click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await expect(menu).toBeVisible()
  await page.waitForTimeout(300)
  const rows = await menu.getByRole('menuitem').evaluateAll((els) => els.map((e) => ({ label: (e.textContent ?? '').trim(), d: [...e.querySelectorAll('svg path')].map((p) => p.getAttribute('d')).join('|') })))
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-rail-menu.png` })
  const withIcon = rows.filter((r) => r.d)
  expect(withIcon.length).toBeGreaterThan(5)
  const dupes = withIcon.filter((r, i) => withIcon.findIndex((o) => o.d === r.d) !== i).map((r) => r.label)
  expect(dupes, 'items sharing an icon with an earlier item').toEqual([])
})
