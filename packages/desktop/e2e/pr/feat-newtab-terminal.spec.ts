import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'

// New tab > Terminal, in the Coding sessions heading: the tab becomes a real login shell in the home folder (the throwaway server spawns it), and closing the tab ends it.
test('Terminal on the New tab opens a working shell', async ({ page, env }) => {
  test.setTimeout(120_000)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  await page.getByTestId('newtab').getByTestId('ntp-terminal').click()
  const tab = page.getByTestId('terminal-tab')
  await expect(tab).toBeVisible()
  await expect(page.getByTestId('newtab')).toHaveCount(0) // the New tab turned into the terminal
  await expect(tab.locator('.xterm')).toBeVisible()
  await expect(tab.locator('.xterm-helper-textarea')).toBeFocused()
  await page.keyboard.type('echo $((6*7))-boathouse\n')
  await expect(tab.locator('.xterm-rows')).toContainText('42-boathouse', { timeout: 20_000 })
  const shells = async () => (await (await fetch(`${env.url}/api/claude-code/sessions/home/shells`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { live: boolean }[]
  expect((await shells()).length).toBe(1)
  await page.keyboard.press('ControlOrMeta+w') // close the tab: the shell goes with it
  await expect(tab).toHaveCount(0)
  await expect.poll(async () => (await shells()).length).toBe(0)
})
