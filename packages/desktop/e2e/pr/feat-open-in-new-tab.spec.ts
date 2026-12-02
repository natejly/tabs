import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openLibraryTab } from '../library'

const BOT = 'Bot 05'
type Env = { url: string; token: string }
async function api(env: Env, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const tabs = (page: Page) => page.locator('.top-rail .bs-tab')

test('a file card opens in a new tab (not a split), reopening focuses it, side by side stays in the menu', async ({ page, env }) => {
  const agents = (await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  await api(env, 'POST', '/api/files', { agentId: agents.find((a) => a.name === BOT)!.id, path: 'open-new-tab.md', text: 'hello' })
  const pane = await openLibraryTab(page, BOT)
  const tile = pane.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^open-new-tab\.md$/ }) })
  await expect(tile).toBeVisible()
  const before = await tabs(page).count()

  await tile.getByRole('button').first().click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Open side by side' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /beside chat/i })).toHaveCount(0)
  await menu.getByRole('menuitem', { name: 'Open in new tab' }).click()
  await expect(tabs(page)).toHaveCount(before + 1)
  await expect(page.getByTestId('split-group')).toHaveCount(0)
  const opened = tabs(page).filter({ hasText: 'open-new-tab' })
  await expect(opened).toHaveCount(1)
  await expect(opened.locator('.bs-body')).toHaveAttribute('aria-selected', 'true')

  // Back to the Library tab, open the same file again: the existing tab is focused, none added.
  await tabs(page).filter({ hasText: 'Library' }).first().locator('.bs-body').click()
  await expect(opened.locator('.bs-body')).toHaveAttribute('aria-selected', 'false')
  await tile.getByRole('button').first().click({ button: 'right' })
  await page.getByRole('menu').getByRole('menuitem', { name: 'Open in new tab' }).click()
  await expect(tabs(page)).toHaveCount(before + 1)
  await expect(opened.locator('.bs-body')).toHaveAttribute('aria-selected', 'true')
})
