import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The per-turn time cap on coding sessions is optional: blank by default ("No limit"), a typed number saves, clearing it saves no cap. Real server, no repos.
const cfg = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/claude-code/config`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { turnCapMin?: number }

test('coding settings: max minutes per turn is blank (no limit) by default, a set value saves, clearing it removes the cap', async ({ page, env }) => {
  test.setTimeout(120_000)
  await openSettingsPage(page, 'General')
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  expect('turnCapMin' in (await cfg(env))).toBe(false) // the server's default: no cap
  await openSettingsPage(page, 'Connections')
  await page.getByRole('button', { name: /Claude Code/ }).first().click() // the repo limits show in Dev mode
  const cap = page.getByLabel('Max minutes per turn')
  await expect(cap).toBeVisible()
  await expect(cap).toHaveValue('')
  await expect(cap).toHaveAttribute('placeholder', 'No limit')
  await expect(page.getByText('Blank means no limit.')).toHaveCount(2) // budget and turn cap

  const save = page.getByRole('button', { name: 'Save', exact: true }).last()
  const put = () => page.waitForResponse((r) => r.url().includes('/api/claude-code/config') && r.request().method() === 'PUT')
  await cap.fill('90')
  let res = put(); await save.click()
  expect((await (await res).json()).turnCapMin).toBe(90)
  await expect(cap).toHaveValue('90')
  expect((await cfg(env)).turnCapMin).toBe(90)

  await cap.fill('')
  res = put(); await save.click()
  const r = await res
  expect(r.request().postDataJSON().turnCapMin).toBeUndefined()
  expect('turnCapMin' in (await r.json())).toBe(false)
  await expect(cap).toHaveValue('')
  expect('turnCapMin' in (await cfg(env))).toBe(false)
})
