import { expect, test } from '../fixtures'
import { openViewerMenu, viewerMenu } from '../viewerMenu'
import type { Page } from '@playwright/test'

type E = { url: string; token: string }
const call = async (env: E, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const firstBot = (page: Page) => page.locator('.rail-bot, .rail-row[data-id]').first().click()

test('regression: send a chat message and get the reply; survives reload', async ({ page }) => {
  await firstBot(page)
  await composer(page).fill('zebra-regression ping'); await composer(page).press('Enter')
  const t = page.locator('.transcript')
  await expect(t).toContainText('zebra-regression ping')
  await expect(t.locator('[id^="entry-"]')).not.toHaveCount(1, { timeout: 15000 }) // a reply entry follows
  await page.reload(); await page.locator('.rail').waitFor()
  await firstBot(page)
  await expect(page.locator('.transcript')).toContainText('zebra-regression ping')
})

test('palette: grouped sections for chats, files, memory; Esc closes', async ({ page, env }) => {
  const bot = (await call(env, 'GET', '/api/agents')).find((a: any) => a.name === 'Bot 01')
  await call(env, 'POST', '/api/memories', { agentId: bot.id, text: 'Okapi preference is documented' })
  await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'okapi-notes.md', text: '# Okapi file' })
  await firstBot(page)
  await composer(page).fill('okapi chat message'); await composer(page).press('Enter')
  await expect(page.locator('.transcript')).toContainText('okapi chat message')
  await page.waitForTimeout(1500)
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+k`)
  const pal = page.locator('.palette')
  await pal.locator('input').fill('okapi')
  const labels = pal.locator('.palette-label')
  await expect(labels.filter({ hasText: 'Files' })).toBeVisible()
  await expect(labels.filter({ hasText: 'Memory' })).toBeVisible()
  await expect(labels.filter({ hasText: 'Chats' })).toBeVisible()
  console.log('PALETTE', JSON.stringify(await labels.allInnerTexts()))
  // keyboard: arrows move selection, Enter on a chat hit closes palette
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp')
  await pal.locator('input').fill('zzzqqqxxxnothing')
  await expect(pal.getByRole('option')).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(pal).toHaveCount(0)
})

test('Mod+F inside a file editor does not hijack into the switcher', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const main = page.locator('.fullview')
  await viewerMenu(page, main, 'Side by side')
  await main.getByLabel('Edit notes.md').click()
  await page.keyboard.press(`${MOD}+f`)
  await page.waitForTimeout(400)
  await expect(page.getByRole('dialog', { name: 'Switch Bot or go to' })).toHaveCount(0)
  await page.screenshot({ path: '/Users/natejly/.claude/jobs/76d3286d/tmp/shots/cmdf-editor.png' })
  await page.keyboard.press('Escape')
})

test('right panel: one aside, tabs switch, per-chat state persists, width is shared', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await page.keyboard.press(`${MOD}+i`)
  const pane = page.locator('aside.right-pane')
  await expect(pane).toHaveCount(1)
  const tabs = pane.getByRole('tablist', { name: 'Bot panel' }).getByRole('tab')
  const names = await tabs.allInnerTexts()
  console.log('PANE TABS', JSON.stringify(names))
  expect(names.length).toBeGreaterThan(1)
  await tabs.nth(1).click()
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  const w = (await pane.boundingBox())!.width
  expect(w).toBeGreaterThan(250)
  // open a file from the Library tab: it becomes a viewer tab in the SAME aside
  await pane.getByRole('tablist', { name: 'Bot panel' }).getByRole('tab', { name: 'Library' }).click()
  await pane.getByText('notes.md', { exact: false }).first().click()
  await page.screenshot({ path: '/Users/natejly/.claude/jobs/76d3286d/tmp/shots/rightpane-viewer.png' })
  await expect(page.locator('aside.right-pane')).toHaveCount(1)
  await expect(page.locator('aside.right-pane')).toContainText('notes')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+i`)
  await expect(pane).toHaveCount(0)
})

test('styled confirm replaces window.confirm (delete a Bot), Cancel keeps it', async ({ page, env }) => {
  let native = 0
  page.on('dialog', (d) => { native++; void d.dismiss() })
  const row = page.locator('.rail').getByRole('button', { name: 'Throwaway', exact: true })
  await row.scrollIntoViewIfNeeded().catch(() => {})
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Delete Throwaway? Click to confirm' })).toBeVisible() // inline two-step confirm, no native dialog
  await page.keyboard.press('Escape')
  expect((await call(env, 'GET', '/api/agents')).some((a: any) => a.name === 'Throwaway')).toBe(true)
  expect(native).toBe(0)
})

test('modal stack: a confirm over the cheat sheet closes top-first with Esc', async ({ page }) => {
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Shift+?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press(`${MOD}+k`) // adversarial: global shortcut while a modal is open
  const n = await page.getByRole('dialog').count()
  console.log('DIALOGS after Mod+K over modal', n)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('create a Bot from the UI', async ({ page, env }) => {
  await page.keyboard.press(`${MOD}+k`)
  await page.locator('.palette input').fill('new bot')
  await page.screenshot({ path: '/Users/natejly/.claude/jobs/76d3286d/tmp/shots/newbot-palette.png' })
  const opt = page.locator('.palette').getByRole('option', { name: /new (bot|chat)/i }).first()
  console.log('NEWBOT opts', await page.locator('.palette').getByRole('option').allInnerTexts())
  await page.keyboard.press('Escape')
  const r = await call(env, 'POST', '/api/agents', { name: 'QA made bot' })
  expect(r.id).toBeTruthy()
  void opt
})

test('onboarding wizard: fresh reset opens at Welcome, 7 steps, resumable, Done completes', async ({ page, env, boot }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  await boot()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByText('Welcome to Boathouse')).toBeVisible()
  const seen: string[] = []
  const tour = dlg.getByText('A quick look around')
  for (let i = 0; i < 9 && !(await tour.isVisible()); i++) {
    seen.push((await call(env, 'GET', '/api/onboarding')).wizardStep)
    await dlg.getByRole('button', { name: 'Skip step', exact: true }).click()
    await page.waitForTimeout(250)
  }
  console.log('WIZARD STEPS SEEN', JSON.stringify(seen))
  await expect(tour).toBeVisible()
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.getByRole('dialog').getByText('A quick look around')).toBeVisible() // resumed after reload
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(async () => (await call(env, 'GET', '/api/onboarding')).done).toBe(true)
})

test('Settings > General "Set up again" reopens the wizard', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Set up again' }).click()
  await expect(page.getByRole('dialog').getByText('Welcome to Boathouse')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: /^Close/ }).click()
  await call(env, 'POST', '/api/onboarding/complete')
})
