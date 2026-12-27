import { test, expect } from '../fixtures'
import { shotPath } from '../shot'
import { enableDevMode, openSettingsPage } from '../settingsNav'

// Models page: three clear ways to connect (API keys first since #1191, then ChatGPT plan, then Claude plan), then the main and background models, then More.
const BADGES = ['Connected', 'Not connected', 'Sign-in expired', 'Needs attention', 'Not working']

test('Models: Claude plan, ChatGPT plan and API keys in order, one badge each; More is trimmed', async ({ page, theme, size }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const s = page.locator('.settings-page')
  const connect = s.locator('section.sec[aria-label="Connect"]')
  await expect(connect.getByText('Your Bots can use any model from what you connect.')).toBeVisible()

  const names = ['API keys', 'ChatGPT plan', 'Claude plan']
  const ys: number[] = []
  for (const n of names) {
    const g = connect.getByRole('group', { name: n, exact: true })
    await expect(g, n).toBeVisible()
    ys.push((await g.boundingBox())!.y)
  }
  expect(ys, 'groups appear in order').toEqual([...ys].sort((a, b) => a - b))
  // one status badge on each of the Claude plan and ChatGPT plan cards
  for (const n of ['Claude plan', 'ChatGPT plan']) await expect(connect.getByRole('group', { name: n, exact: true }).locator('.badge'), n).toHaveCount(1)
  for (const n of names.slice(1)) await expect(connect.getByRole('group', { name: n, exact: true }).locator('.badge').first()).toHaveText(new RegExp(`^(${BADGES.join('|')})$`))

  // API keys: Anthropic and OpenAI come from the fixture's environment keys; each row has exactly one badge
  const keys = connect.getByRole('group', { name: 'API keys', exact: true })
  await expect(keys.getByText('Pay for what you use with a key from a provider.')).toBeVisible()
  for (const n of ['Anthropic', 'OpenAI']) {
    const row = keys.getByRole('group', { name: n, exact: true })
    await expect(row.locator('.badge')).toHaveText('Connected')
    await expect(row.getByText('Set on this computer, not in Tabs.')).toBeVisible()
  }
  await expect(keys.getByRole('group', { name: 'Fireworks', exact: true }).locator('.badge')).toHaveCount(1) // the fixture may or may not carry a Fireworks key
  await expect(keys.getByRole('button', { name: 'Add another provider' })).toBeVisible()
  await expect(keys.getByText('Keys are stored encrypted on this computer and never shown again.')).toBeVisible()

  // ChatGPT plan: not signed in, so a sign-in button and no billing switches
  const gpt = connect.getByRole('group', { name: 'ChatGPT plan', exact: true })
  await expect(gpt.locator('.badge')).toHaveText('Not connected')
  await expect(gpt.getByText('Use your ChatGPT subscription.')).toBeVisible()
  await expect(gpt.getByRole('button', { name: 'Sign in with ChatGPT' })).toBeVisible()
  await expect(gpt.getByRole('switch')).toHaveCount(0)

  await expect(s.getByText('Nothing is connected yet')).toHaveCount(0)
  await expect(s.getByText('Your main model is not connected')).toHaveCount(0)
  await expect(s.getByRole('heading', { name: 'Models', exact: true, level: 2 })).toBeVisible() // level 2: the page also has a screen-reader-only h1 "Models"
  await expect(s.getByText("Used by every Bot that doesn't have its own model. Change a Bot's own model in its settings.")).toBeVisible()
  await expect(s.getByRole('combobox', { name: 'Main model', exact: true })).toBeVisible()

  // The Background model and Thinking effort are on Advanced now; the Backup model and Models on this Mac are Dev mode only
  await expect(s.getByLabel('Backup model', { exact: true })).toHaveCount(0)
  await expect(s.getByLabel('Models on this Mac')).toHaveCount(0)
  await expect(s.getByRole('combobox', { name: 'Background model', exact: true })).toBeVisible() // the quick, safety and activity-line models are one Background model now
  await openSettingsPage(page, 'Advanced')
  await expect(s.getByLabel('Thinking effort', { exact: true })).toBeVisible()
  await expect(s.getByLabel('Backup model', { exact: true })).toHaveCount(0)
  await expect(s.getByLabel('Quick check model')).toHaveCount(0)
  await openSettingsPage(page, 'Models')

  await page.screenshot({ path: shotPath('provider-setup-routes', `models-${theme}-${size.width}.png`), fullPage: true })
  await s.evaluate((el) => { el.scrollTop = 0 })
  await s.screenshot({ path: shotPath('provider-setup-routes', `models-page-${theme}-${size.width}.png`) })
})

test('Dev mode adds Models on this Mac, under Engines & plugins', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page)
  await openSettingsPage(page, 'advanced/engines')
  const s = page.locator('.settings-page')
  await expect(s.getByLabel('Models on this Mac')).toBeVisible()
  await openSettingsPage(page, 'Models')
  await expect(s.getByLabel('Models on this Mac')).toHaveCount(0)
})
