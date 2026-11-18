import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { viewerMenu } from '../viewerMenu'
import { openSettingsPage } from '../settingsNav'

test('files: the Library has one search that filters the grid, and a file opens full screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(page.locator('h1.page-title', { hasText: 'Files' })).toHaveCount(0)
  await expect(page.getByText('Mine · Bots')).toHaveCount(0)
  await expect(page.getByText('Choose a file')).toHaveCount(0)
  await expect(page.getByText('All kinds')).toHaveCount(0)
  await expect(page.getByText('Auto-save long replies')).toHaveCount(0)
  const search = page.getByRole('searchbox', { name: 'Search library' })
  await expect(search).toBeVisible()
  const bb = await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: 'All files' }).boundingBox()
  const sb = await search.boundingBox()
  expect(sb && bb && sb.y < bb.y && sb.x < 400 && bb.x < 400).toBe(true) // the search sits above the Bot list, in the rail
  const cards = page.getByRole('main', { name: 'Library' }).locator('.lib-card')
  await search.fill('zzz-no-such-file')
  await expect(page.getByRole('main', { name: 'Library' }).getByText('No matches')).toBeVisible()
  await search.fill('')
  await expect(cards.filter({ hasText: 'notes.md' }).first()).toBeVisible()

  const main = await openLibraryFileFull(page, 'Bot 01', 'notes.md')
  await expect(main.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0) // the tab has the ×
  await expect(main.getByRole('button', { name: 'Reload' })).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'Copy', exact: true })).toHaveCount(0)
  await expect(main.locator('.badge', { hasText: /^File$/ })).toHaveCount(0)
  await viewerMenu(page, main, 'Side by side')
  const editor = main.getByLabel('Edit notes.md')
  await editor.click()
  await page.keyboard.type('SPLIT-LIVE')
  await expect(main.getByLabel('Preview')).toContainText('SPLIT-LIVE')
  await page.keyboard.press('Escape') // leaves the editor
  await expect(editor).toHaveCount(0)
  await page.keyboard.press('Escape') // leaves full screen
  await expect(page.locator('.chat-stage[data-full]')).toHaveCount(0)
  const pane = page.getByRole('group', { name: / (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last() // the file is a workbench tab pane (the Bot panel hosts no viewer)
  await expect(pane.getByRole('button', { name: 'More', exact: true })).toBeVisible()
})

test('settings has no long-replies switch: saving long replies as files is always on', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced') // the switch lived under Files and backup on Advanced; removed (delete files in the Library instead)
  await expect(page.getByRole('switch', { name: 'Dev mode' })).toBeVisible() // the page is up
  await expect(page.getByRole('switch', { name: 'Save long replies as files' })).toHaveCount(0)
})

