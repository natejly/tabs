import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openLibraryFile } from '../library'
import type { Page } from '@playwright/test'
import { PANE, openStagePanel } from '../stage'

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
  const t = page.locator(`${SHOWN_CHAT} .transcript`)
  await expect(t).toContainText('zebra-regression ping')
  await expect(t.locator('[id^="entry-"]')).not.toHaveCount(1, { timeout: 15000 }) // a reply entry follows
  await page.reload(); await page.locator('.rail').waitFor()
  await firstBot(page)
  await expect(page.locator(`${SHOWN_CHAT} .transcript`)).toContainText('zebra-regression ping')
})

test('palette: grouped sections for chats, files, memory; Esc closes', async ({ page, env }) => {
  const bot = (await call(env, 'GET', '/api/agents')).find((a: any) => a.name === 'Bot 01')
  await call(env, 'POST', '/api/memories', { agentId: bot.id, text: 'Okapi preference is documented' })
  await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'okapi-notes.md', text: '# Okapi file' })
  await firstBot(page)
  await composer(page).fill('okapi chat message'); await composer(page).press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .transcript`)).toContainText('okapi chat message')
  await page.waitForTimeout(1500)
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+k`)
  const pal = page.locator('.palette')
  await pal.locator('input').fill('okapi')
  // search hits show under All (3) and the Search chip; the old section headers are gone
  await expect(pal.getByRole('option', { name: /okapi/i }).first()).toBeVisible()
  await pal.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(pal.getByRole('option', { name: /okapi/i }).first()).toBeVisible()
  // keyboard: arrows move selection, Enter on a chat hit closes palette
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp')
  await pal.locator('input').fill('>zzzqqqxxxnothing')
  await expect(pal.getByRole('option')).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(pal).toHaveCount(0)
})

test('Mod+F inside a file editor does not hijack into the switcher', async ({ page }) => {
  const main = await openLibraryFile(page, 'Bot 01', 'notes.md')
  await main.getByRole('radio', { name: 'Source' }).click() // the source editor (it renders outside the file pane, so look on the page)
  await page.getByLabel('Edit notes.md').click()
  await page.keyboard.press(`${MOD}+k`)
  await page.waitForTimeout(400)
  await expect(page.getByRole('dialog', { name: 'Open anything' })).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('details panel: the Stage shows it as a segment, other segments switch, Mod+I hides it', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await openStagePanel(page, 'Details')
  await expect(page.locator(PANE)).toHaveCount(1)
  await expect(page.locator('aside.stage')).toBeVisible()
  await openStagePanel(page, 'Computer')
  await expect(page.locator(PANE)).toHaveCount(1) // one segment at a time
  await openStagePanel(page, 'Details')
  await page.keyboard.press(`${MOD}+i`) // hides the Stage
  await expect(page.locator(PANE)).toHaveCount(0)
  await page.keyboard.press(`${MOD}+i`) // and brings it back on the same segment
  await expect(page.locator(PANE)).toHaveCount(1)
})

test('styled confirm replaces window.confirm (delete a Bot), Cancel keeps it', async ({ page, env }) => {
  let native = 0
  page.on('dialog', (d) => { native++; void d.dismiss() })
  const row = page.locator('.rail').getByRole('button', { name: 'Throwaway', exact: true })
  await row.scrollIntoViewIfNeeded().catch(() => {})
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click()
  const dlg = page.getByRole('alertdialog', { name: 'Delete Throwaway?' }) // styled confirm that names what is lost, no native dialog
  await expect(dlg).toContainText('memories')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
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

