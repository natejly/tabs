import { expect, test } from '../fixtures'
import { openViewerMenu, viewerMenu } from '../viewerMenu'
import { openSettingsPage } from '../settingsNav'

test('files: browse and recent share a search, and a file opens full screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(page.locator('h1.page-title', { hasText: 'Files' })).toHaveCount(0)
  await expect(page.getByText('Mine · Bots')).toHaveCount(0)
  await expect(page.getByText('Choose a file')).toHaveCount(0)
  await expect(page.getByText('All kinds')).toHaveCount(0)
  await expect(page.getByText('Auto-save long replies')).toHaveCount(0)
  const search = page.getByRole('searchbox', { name: 'Search titles and contents' })
  const browse = page.getByRole('radio', { name: 'Browse' })
  await expect(search).toBeVisible()
  await expect(browse).toBeVisible()
  const sb = await search.boundingBox()
  const bb = await browse.boundingBox()
  expect(sb && bb && sb.y < bb.y && sb.x < 400 && bb.x < 400).toBe(true)

  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const main = page.locator('.fullview')
  await expect(main.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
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
  await page.keyboard.press('Escape')
  await expect(main).toHaveCount(0)
  await expect(search).toBeVisible()

  await page.getByRole('radio', { name: 'Recent' }).click()
  await expect(search).toBeVisible()
  await page.getByRole('button', { name: /notes\.md/ }).first().click()
  await expect(main.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await expect(main.getByRole('button', { name: 'More for notes.md' })).toBeVisible()
})

test('settings models keeps long replies', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Memory') // sits with the memory lists now
  await expect(page.getByRole('switch', { name: 'Save long replies as files' })).toBeVisible()
})

test('closing a file in the Bot panel returns to its files', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01' }).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.locator('.right-pane')
  await pane.getByRole('tab', { name: 'Library' }).click()
  await pane.getByRole('button', { name: 'notes.md', exact: true }).click()
  await pane.getByRole('button', { name: 'Back to Files', exact: true }).click()
  await expect(pane.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true')
  await expect(pane.getByRole('button', { name: 'notes.md', exact: true })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Tool running' })).toHaveCount(0)
})
