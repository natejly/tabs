import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { PANEL } from '../stage'

// New tab slash shortcuts: `/c`, `/t`, `/l` (and longer aliases) jump to the same rows a click would use.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/newtab-slash'
const box = (page: import('@playwright/test').Page) => page.getByTestId('newtab').getByRole('combobox')
async function open(page: import('@playwright/test').Page, bot: string) {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.getByTestId('new-tab-btn').click()
  await expect(page.getByTestId('newtab')).toBeVisible()
  await box(page).fill('') // focus the field
}

test('/te lists New terminal first with its aliases; /t Enter opens a terminal', async ({ page, env }) => {
  test.setTimeout(120_000)
  await open(page, env.throwaway)
  await box(page).fill('/te')
  const rows = page.getByTestId('newtab').getByRole('option')
  await expect(rows.first()).toContainText('New terminal')
  await expect(rows.first()).toContainText('/t /term /terminal')
  await box(page).fill('/t')
  await box(page).press('Enter')
  await expect(page.getByTestId('terminal-tab')).toBeVisible()
  await expect(page.getByTestId('newtab')).toHaveCount(0)
})

test('/c Enter starts the coding flow (the Sessions composer)', async ({ page, env }) => {
  await open(page, env.throwaway)
  await box(page).fill('/c')
  await expect(page.getByTestId('newtab').getByRole('option').first()).toContainText('Start coding session')
  await box(page).press('Enter')
  await expect(page.getByTestId('sessions-panel')).toBeVisible()
  await expect(page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).toBeFocused()
})

test('/l Enter opens the Library; a path is still a path', async ({ page, env }) => {
  await open(page, env.throwaway)
  await box(page).fill('/Users/x')
  await expect(page.getByTestId('newtab').getByRole('option').first()).toContainText('/Users/x') // the normal Go row, not a command
  await box(page).fill('/l')
  await box(page).press('Enter')
  await expect(page.getByTestId('newtab')).toHaveCount(0)
  await expect(page.locator(PANEL).getByRole('region', { name: 'Library', exact: true })).toBeVisible()
})

test('screenshot: / typed', async ({ page, env, theme }) => {
  mkdirSync(SHOTS, { recursive: true })
  await open(page, env.throwaway)
  await box(page).fill('/')
  await expect(page.getByTestId('newtab').getByRole('option').first()).toContainText('/c')
  await page.screenshot({ path: `${SHOTS}/${theme}-slash.png` })
})
