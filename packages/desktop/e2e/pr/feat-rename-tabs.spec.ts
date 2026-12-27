import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage, PAGE_LABELS } from '../settingsNav'
import { ADVANCED_PAGES, type SettingsPage } from '../../src/renderer/src/lib/nav'

// Stored and wire names keep the old spelling (ARCHITECTURE.md), and a checkout can sit in a folder of any name, so paths and links are dropped before the check.
const leftovers = async (page: Page): Promise<string[]> =>
  (await page.locator('body').innerText()).replace(/(?:~|\/|boathouse:\/\/)\S*/g, '').split('\n').filter((l) => /boathouse/i.test(l))

const check = async (page: Page, ids: readonly SettingsPage[]): Promise<void> => {
  for (const id of ids) {
    await openSettingsPage(page, id)
    await expect.poll(() => leftovers(page), { message: `Settings > ${id}` }).toEqual([])
  }
}

test('no screen the owner reads says Boathouse', async ({ page }) => {
  expect(await leftovers(page)).toEqual([])
  const basic = (Object.keys(PAGE_LABELS) as SettingsPage[]).filter((id) => !ADVANCED_PAGES.includes(id) && (id !== 'snapshots' || process.platform === 'darwin')) // SnapShots needs the Mac helper
  await check(page, basic) // before Dev mode, which lists skills by their stored ids
  await enableDevMode(page)
  await check(page, ADVANCED_PAGES)
})
