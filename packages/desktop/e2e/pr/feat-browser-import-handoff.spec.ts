import http from 'node:http'
import { gotoUrl, showChat } from '../stage'
import { devOn } from '../devMode'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > Browser out of Dev mode, the Chrome import sheet (never run to completion: it would read the real Chrome and Keychain), and the hand-off sheet.
// Local fixture page only. QA_SHOTS=<dir> also saves screenshots (kept outside git).
const shot = async (page: import('@playwright/test').Page, name: string) => { if (process.env.QA_SHOTS) await page.screenshot({ path: `${process.env.QA_SHOTS}/${name}.png` }) }

test('Settings, Browser shows without Dev mode: import card, passwords, history, Shared with Bots, default browser (Later)', async ({ page, size, theme }) => {
  await page.locator('.rail').waitFor()
  if (await page.evaluate(() => document.documentElement.hasAttribute('data-dev'))) await page.keyboard.press('ControlOrMeta+Shift+t') // Dev mode off
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-dev'))
  await openSettingsPage(page, 'general')
  const sec = page.getByRole('region', { name: 'Browser', exact: true })
  await sec.scrollIntoViewIfNeeded()
  await expect(sec.getByRole('heading', { name: 'Import from Chrome' })).toBeVisible()
  await expect(sec).toContainText('Nothing imported yet.')
  await expect(sec.getByRole('heading', { name: 'Saved passwords' })).toBeVisible()
  await expect(sec.getByRole('heading', { name: 'Browsing history' })).toBeVisible()
  await expect(sec.getByRole('heading', { name: 'Shared with Bots' })).toBeVisible()
  await expect(sec).toContainText('Nothing right now. Bots browse in their own browser and never touch yours.')
  await expect(sec).toContainText('Make Boathouse your default browser')
  await expect(sec.getByText('Later', { exact: true })).toBeVisible()
  await shot(page, `settings-browser-${size.width}-${theme}`)
  await sec.getByRole('button', { name: 'Import from Chrome…' }).click()
  const sheet = page.getByRole('dialog', { name: 'Bring your Chrome into Boathouse' })
  await expect(sheet.getByLabel('Chrome profile')).toBeVisible()
  for (const n of ['Logins (cookies)', 'Bookmarks', 'History (last 90 days)']) await expect(sheet.getByRole('checkbox', { name: new RegExp(n.replace(/[()]/g, '\\$&')) })).toBeChecked()
  await expect(sheet.getByRole('checkbox', { name: /Passwords/ })).not.toBeChecked() // F23: off by default
  await expect(sheet).toContainText('Stays on this Mac. Bots never see your passwords or logins unless you hand a page to one.')
  await shot(page, `import-sheet-${size.width}-${theme}`)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toHaveCount(0)
})

test('hand-off sheet: task prefilled, Bot select, login checkbox on, Hand off posts the task in the Bot chat', async ({ page, size, theme }) => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Lisbon in 3 days</title><p>guide</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  try {
    await page.locator('.rail').waitFor()
    await devOn(page) // the owner's Browser tab is Dev mode only until the Stage replaces tabs
    await page.keyboard.press('Meta+t')
    await gotoUrl(page, url)
    await expect(page.locator('.bs-tab', { hasText: 'Lisbon' })).toBeVisible()
    await page.locator('.wtb .wtb-agent').click(); await page.getByRole('menuitem', { name: /^Hand this tab to / }).click()
    const sheet = page.getByRole('dialog', { name: /^Hand this page to .*\?$/ })
    await expect(sheet.getByLabel(/^What should .* do\?$/)).toHaveValue('Finish this for me')
    await expect(sheet.getByLabel('Hand to')).toBeVisible()
    await expect(sheet.getByRole('checkbox', { name: /^Share my login for / })).toBeChecked()
    await expect(sheet).toContainText('uses its own browser and never sees your passwords. Take it back any time.')
    await expect(sheet).toContainText('Copies only this site’s login. It stays on this Mac.')
    await shot(page, `handoff-sheet-${size.width}-${theme}`)
    await sheet.getByLabel(/^What should .* do\?$/).fill('check the dates')
    await sheet.getByRole('button', { name: 'Hand off' }).click()
    await expect(sheet).toHaveCount(0)
    // the task is the owner's message in the Bot's chat, the page rides as a chip
    await expect(page.locator('.page-chip').first()).toBeVisible()
    await expect(page.getByText('check the dates').first()).toBeVisible()
  } finally { srv.close() }
})

test('@ this page chip shows while a page is open and fills the composer', async ({ page, size }) => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><p>hi</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  try {
    await page.locator('.rail').waitFor()
    await devOn(page)
    await page.keyboard.press('Meta+t')
    await gotoUrl(page, url)
    await expect(page.locator('.bs-tab', { hasText: 'Fixture' })).toBeVisible()
    await showChat(page) // 900px: the chat and the Stage take turns
    const chip = page.getByRole('button', { name: '@ this page' })
    if (size.width < 1000) { await expect(chip).toHaveCount(0); return } // 900px: the chip is for the page in front, and the chat in front means the Stage is hidden, so no page is
    await expect(chip).toBeVisible()
    await chip.click()
    await expect(page.locator('textarea').last()).toHaveValue(/@this page /)
  } finally { srv.close() }
})
