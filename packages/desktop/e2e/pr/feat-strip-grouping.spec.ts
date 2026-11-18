import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { openStagePanel } from '../stage'

// The "@ this page" chip shows while a page tab is in front (and not for a panel); a link in chat opens as a page tab, ⌘-click beside. Strip order is unit-tested (browserTabs.test.ts).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/strip-grouping'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('@ this page follows the page in front; a link in chat opens as a page tab on the Stage', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const id = await page.locator('.rail .rail-bot').first().getAttribute('data-id')
  await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: id, messageId: crypto.randomUUID(), text: 'look at [the fixture](http://127.0.0.1:9/linked)' }) })
  const link = page.locator('.cs-chat a', { hasText: 'the fixture' }).first()
  await expect(link).toBeVisible({ timeout: 30_000 })
  const chip = page.locator('.tpc-chip')
  await expect(chip).toHaveCount(0) // no page open
  await page.locator('.cs-chat').click({ position: { x: 4, y: 120 } }).catch(() => {})
  await link.click()
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toBeVisible() // a tab, not the system browser
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(1)
  if (vp.width < 1000) return // a narrow window shows the Stage or the chat, never both: the chip lives in the composer
  await expect(chip).toBeVisible({ timeout: 10_000 })
  await shot('chip')
  await openStagePanel(page, 'Details') // a panel in front: no page to attach
  await expect(chip).toHaveCount(0)
  await page.locator('.top-rail .bs-tab[data-kind="web"] .bs-body').click()
  await expect(chip).toBeVisible()
  // ⌘-click opens a second one beside
  await link.click({ modifiers: [MOD] })
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
})
