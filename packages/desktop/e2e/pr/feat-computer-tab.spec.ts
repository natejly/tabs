import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

// PR 1.7: the Bot's screen is a `computer` tab with Take over, opened from the top row of the Computer pin's list and from the New tab's "<Bot>'s screen" row.
// /api/box and /api/display are STUBBED at fetch (no real box or VNC).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-computer-tab'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('the Computer pin’s top row and the New tab’s screen row open the Bot’s screen as a tab with Take over', async ({ page, env }) => {
  await page.evaluate((agentId) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${agentId}/box`) return json({ state: 'running', provider: 'stub', label: 'stub' })
      if (path === `/api/agents/${agentId}/display`) return json({ display: 'unavailable', state: 'running' })
      return orig(input, init)
    }
  }, env.throwaway)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const pane = await openStagePanel(page, 'Computer')
  const row = pane.getByTestId('computer-screen-row')
  await expect(row).toContainText("Throwaway's computer")
  await expect(row).toContainText('Running')
  await row.click()
  const tab = page.locator('.stage-item[data-kind="computer"]:not(.kept)')
  await expect(tab.getByTestId('computer-tab')).toBeVisible()
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toContainText("Throwaway's screen")
  await expect(tab.getByRole('button', { name: 'Take over' })).toBeVisible()
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: `${SHOTS}/computer-tab.png` })

  // From the New tab: the screen row becomes the (already open) tab, so no second copy opens.
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  await body.getByRole('option', { name: /Throwaway's computer/ }).click()
  await expect(page.locator('.top-rail .bs-tab[data-kind="computer"]')).toHaveCount(1)
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(0)
  await expect(tab.getByTestId('computer-tab')).toBeVisible()
})
