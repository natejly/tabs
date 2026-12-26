import { expect, test } from '../fixtures'
import { shotPath } from '../shot'

// Workflows in the app: start a run by hand, switch a trigger on, and reach the outside agents section from the palette. The scripted fake model answers; nothing outside is called.
const SOURCE = `export default {
  name: 'e2e-run',
  version: '1',
  triggers: { webhook: true, daily: '09:00' },
  run: async (w) => ({ got: w.input }),
}
`

test('start a run from the app and switch a trigger on', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-dark', 'large-dark only')
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const settings = await (await fetch(`${env.url}/api/settings`, { headers })).json()
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers, body: JSON.stringify({ ...settings, workflowsEnabled: true }) })
  const saved = await fetch(`${env.url}/api/workflows/files/e2e-run.ts`, { method: 'PUT', headers, body: JSON.stringify({ source: SOURCE }) })
  expect(saved.ok, await saved.text()).toBe(true)

  await page.locator('.rail').waitFor()
  await page.reload() // the palette reads settings.workflowsEnabled from the loaded app
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  const search = page.getByPlaceholder(/Open, create or search/)
  await search.fill('Open workflows')
  await page.getByRole('option', { name: /Open workflows/ }).first().click()
  await page.getByRole('radio', { name: 'Definitions' }).click()
  await page.getByRole('button', { name: 'Run e2e-run version 1' }).click()
  await page.getByRole('textbox', { name: 'Input for e2e-run (JSON, optional)' }).fill('{"n":1}')
  const triggers = page.getByTestId('wf-triggers')
  await expect(triggers).toContainText('Daily at 09:00')
  await triggers.getByRole('switch', { name: 'Webhook' }).click()
  await expect(triggers.getByRole('button', { name: 'Copy URL' })).toBeVisible()
  await page.screenshot({ path: shotPath('workflows-mcp', 'definitions.png') })
  await page.getByRole('button', { name: 'Start run' }).click()
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/workflows/runs`, { headers })).json()) as { workflow: string; status: string }[]).find((r) => r.workflow === 'e2e-run')?.status).toBe('done')
  await expect(page.getByText('e2e-run').first()).toBeVisible()
  await page.screenshot({ path: shotPath('workflows-mcp', 'run.png') })

  // The palette entry lands on the outside agents section.
  await page.reload() // out of Settings, back to the app
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder(/Open, create or search/).fill('Use Tabs in another app')
  await page.getByRole('option', { name: /Use Tabs in another app \(MCP\)/ }).first().click()
  await expect(page.locator('[data-setting="coding.outside-agents"]')).toBeInViewport({ ratio: 0.1 })
  await page.screenshot({ path: shotPath('workflows-mcp', 'outside.png') })
})
