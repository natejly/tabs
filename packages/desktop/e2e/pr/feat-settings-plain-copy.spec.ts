import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures'
import { shotPath } from '../shot'
import { openSettingsPage } from '../settingsNav'

// No provider keys anywhere (fixtures `keys: false`): the empty states a brand-new user sees.
// A worker option cannot go in a describe, so the whole file runs keyless; a test that needs keys belongs in another spec file.
test.use({ keys: false })

{

  /** No model rows at all (the "Default" / "Use default" choice is not a model), and a link to Models. */
  async function expectEmptyPicker(scope: Locator, name: string, page: Page) {
    const sel = scope.getByRole('combobox', { name, exact: true }).first()
    await expect(sel, `${name} picker`).toBeVisible()
    await expect(sel.locator('optgroup option'), `${name} has no model options`).toHaveCount(0)
    await expect(scope.getByRole('button', { name: 'Connect a model provider' }).first(), `${name} link`).toBeVisible()
    return page
  }
  async function expectLandsOnModels(page: Page, link: Locator) {
    await link.click()
    await expect(page.locator('.settings-page').getByRole('heading', { name: 'Connect' })).toBeVisible()
    await expect(page.locator('.set-nav').getByRole('tab', { name: 'Models & accounts', exact: true })).toHaveAttribute('aria-selected', 'true')
  }

  test('the throwaway server really has no keys', async ({ env }) => {
    const h = { authorization: `Bearer ${env.token}` }
    const providers = await (await fetch(`${env.url}/api/providers`, { headers: h })).json() as { id: string; connected: boolean; source?: string; models: unknown[] }[]
    expect(providers.filter((p) => p.id !== 'local' && p.id !== 'claude-cli' && (p.connected || p.source))).toEqual([])
    expect(providers.flatMap((p) => p.models)).toEqual([])
  })

  test('Models: banner, three Not connected routes, empty Main model picker', async ({ page, theme, size }) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    const s = page.locator('.settings-page')
    await expect(s.getByText('Nothing is connected yet')).toBeVisible()
    const connect = s.locator('section.sec[aria-label="Connect"]')
    const keys = connect.getByRole('group', { name: 'API keys', exact: true })
    for (const n of ['Anthropic', 'OpenAI', 'Fireworks']) {
      const row = keys.getByRole('group', { name: n, exact: true })
      await expect(row.locator('.badge'), n).toHaveText('Not connected')
      await expect(row.getByRole('button', { name: 'Add key' }), n).toBeVisible()
      await expect(row.getByRole('link', { name: 'Get a key' }).or(row.getByRole('button', { name: 'Get a key' })), n).toBeVisible()
    }
    await expect(connect.getByRole('group', { name: 'ChatGPT plan', exact: true }).locator('.badge')).toHaveText('Not connected')
    await expectEmptyPicker(s, 'Main model', page)
    await s.evaluate((el) => { el.scrollTop = 0 })
    await page.screenshot({ path: shotPath('settings-plain-copy', `models-empty-${theme}-${size.width}.png`) })
    await expectLandsOnModels(page, s.getByRole('button', { name: 'Connect a model provider' }).first())
  })

  test('composer picker is empty and its link lands on Models', async ({ page, theme, size }) => {
    // The picker is one button now: with nothing connected it lists no models and goes straight to Models.
    const picker = page.getByRole('group', { name: 'Model and plan' }).getByRole('button', { name: /^Model: / })
    await expect(picker, 'Model picker').toBeEnabled()
    await expect(picker).toHaveAttribute('title', 'Connect a model provider')
    await page.locator('.composer').first().screenshot({ path: shotPath('settings-plain-copy', `composer-empty-${theme}-${size.width}.png`) })
    await expectLandsOnModels(page, picker)
  })

  test('Bot editor picker is empty and its link lands on Models', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
    await page.reload()
    await page.locator('.rail.wide').waitFor()
    await page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: /^Bot 13$/ }) }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
    const dlg = page.getByRole('dialog')
    const more = dlg.locator('details', { has: page.locator('summary', { hasText: /^More$/ }) }) // the Model field sits under the editor's More
    if (!(await more.evaluate((d) => (d as HTMLDetailsElement).open))) await more.locator('summary').click()
    await expectEmptyPicker(dlg, 'Model', page)
    await expectLandsOnModels(page, dlg.getByRole('button', { name: 'Connect a model provider' }))
  })
}
