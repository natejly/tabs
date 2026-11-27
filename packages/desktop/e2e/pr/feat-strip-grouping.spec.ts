import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { setLayout } from '../stage'

// A link in chat opens as a page tab, ⌘-click beside. Strip order is unit-tested (browserTabs.test.ts).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/strip-grouping'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('a link in chat opens as a page tab on the Stage; ⌘-click opens a second beside', async ({ page, env, theme, size: vp }) => {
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
  await page.locator('.cs-chat').click({ position: { x: 4, y: 120 } }).catch(() => {})
  await link.click()
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toBeVisible() // a tab, not the system browser
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(1)
  if (vp.width < 1000) return // a narrow window shows the Stage or the chat, never both
  await shot('link-tab')
  // (The "@ this page" chip was removed (71bcadb49); a page is attached from the composer's Attach menu.)
  await setLayout(page, 'split') // a page opens the Stage in Full, where the chat is a drawer: show both
  // ⌘-click opens a second one beside
  await link.click({ modifiers: [MOD] })
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
})
