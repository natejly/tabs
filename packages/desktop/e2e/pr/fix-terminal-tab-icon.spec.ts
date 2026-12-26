import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'

// The terminal tab shows the terminal icon in the strip (it used to fall through to the globe).
test('New terminal tab has a terminal icon', async ({ page, env }) => {
  test.setTimeout(120_000)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  await page.getByRole('option', { name: 'New terminal', exact: true }).click()
  mkdirSync('/tmp/fix-terminal-tab-icon', { recursive: true })
  const tab = page.locator('.bs-tab[data-kind="terminal"]')
  await expect(tab).toBeVisible()
  await expect(tab.locator('.bs-ico svg')).toHaveAttribute('data-icon', 'terminal')
  await expect(page.getByTestId('terminal-tab').locator('.xterm')).toBeVisible()
  await page.screenshot({ path: '/tmp/fix-terminal-tab-icon/tab.png' })
})
