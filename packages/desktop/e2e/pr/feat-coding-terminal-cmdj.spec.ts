import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'
import { stub } from '../codeSessionStub'

// ⌘J in a coding tab toggles a terminal docked under it: an owner shell in the session's folder (the server resolves it; the client sends no path), alive while hidden, focus follows the dock.

test('⌘J opens a terminal dock for the session folder, hides it, and does nothing outside a coding tab', async ({ page, env }) => {
  test.setTimeout(120_000)
  info_allow(test)
  const SHOTS = test.info().outputDir
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const posts = () => page.evaluate(() => (window as unknown as { __shellPosts: unknown[] }).__shellPosts)
  const dock = page.getByTestId('ct-dock')
  await expect(dock).toBeHidden()

  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeVisible()
  await expect(page.getByTestId('ct-dock-term').getByTestId('code-term')).toBeVisible()
  // the shell is started for the session id with no folder in the request: the server resolves the session's own cwd
  await expect.poll(async () => (await posts()).length).toBe(1)
  expect(Object.keys((await posts())[0] as object)).not.toContain('cwd')
  await expect(page.getByTestId('ct-dock-term')).toContainText('/repo/wt')
  await expect(page.locator('.ct-dock .xterm-helper-textarea')).toBeFocused()
  await page.screenshot({ path: `${SHOTS}/dock-open.png` })

  // ⌘J works with focus inside the terminal, hides it, and the composer gets focus back
  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeHidden()
  await expect(tab.locator('.ct-composer textarea')).toBeFocused()
  // showing it again reuses the shell (no second start) and deletes nothing
  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeVisible()
  expect((await posts()).length).toBe(1)
  expect(await page.evaluate(() => (window as unknown as { __shellDeletes: string[] }).__shellDeletes.length)).toBe(0)
  // the header button toggles too
  await page.getByTestId('ct-dock-toggle').click()
  await expect(dock).toBeHidden()

  // closing the tab kills the shell; ⌘J with no coding tab does nothing
  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeVisible()
  await page.keyboard.press('ControlOrMeta+w')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shellDeletes: string[] }).__shellDeletes.length)).toBe(1)
  await expect(tab).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('ct-dock')).toHaveCount(0)
  expect((await posts()).length).toBe(1)
})

function info_allow(t: typeof test): void { t.info().annotations.push({ type: 'allow-console-error', description: 'WebSocket connection' }) }
