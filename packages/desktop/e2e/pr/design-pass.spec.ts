import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// Before/after screenshots of the main desktop screens. Usage: DESIGN_SHOTS_DIR=<dir> playwright test ... e2e/pr/design-pass.spec.ts
const dir = process.env.DESIGN_SHOTS_DIR

const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(shownChat(page).box).toBeVisible()
}
const settingsTab = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav').getByRole('tab', { name, exact: true }).click()
}

test('design-pass screenshots', async ({ page, env, theme, boot }) => {
  test.skip(!dir, 'DESIGN_SHOTS_DIR unset')
  test.setTimeout(240_000)
  mkdirSync(dir!, { recursive: true })
  const failed: string[] = []
  const settle = () => page.waitForTimeout(700)
  const shot = (name: string) => page.screenshot({ path: join(dir!, `${theme}-${name}.png`) })
  const screen = async (name: string, fn: () => Promise<void>) => {
    try {
      await boot() // clean slate: reload, closes any overlay
      await fn(); await settle(); await shot(name)
    } catch (e) { failed.push(name); console.log(`SCREEN FAILED ${name}: ${String(e).split('\n')[0]}`) }
  }

  await screen('chat', async () => {
    await openBot(page, 'Bot 02')
    const box = shownChat(page).box
    await box.fill('Hello! Can you summarize what you can do for me?')
    await box.press('Enter')
    await expect(page.locator(`${SHOWN_CHAT} .assistant .md`).first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0, { timeout: 20_000 })
    await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0, { timeout: 20_000 })
    await expect(page.locator(`${SHOWN_CHAT} .assistant .md`).filter({ hasText: 'Mock reply' }).last()).toBeVisible()
  })
  await screen('chat-empty', async () => { await openBot(page, 'Bot 10') })
  await screen('files', async () => { await page.getByRole('button', { name: 'Library', exact: true }).click() })
  await screen('files-empty', async () => { await openBot(page, 'Bot 11'); await page.keyboard.press('ControlOrMeta+i') })
  await screen('routines', async () => { await settingsTab(page, 'Routines') })
  await screen('settings-general', async () => { await settingsTab(page, 'General') })
  await screen('settings-appearance', async () => { await settingsTab(page, 'Appearance') })
  await screen('settings-models', async () => { await settingsTab(page, 'Models') })
  await screen('palette', async () => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette-list').waitFor() })
  await screen('details', async () => { await openBot(page, 'Bot 01'); await page.keyboard.press('ControlOrMeta+i') })
  await screen('onboarding-1', async () => {
    await settingsTab(page, 'General')
    await page.getByRole('button', { name: 'Run setup again' }).click()
    await expect(page.getByRole('dialog').getByText('Welcome to Tabs')).toBeVisible()
  })
  await fetch(`${env.url}/api/onboarding/complete`, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } }) // 'Run setup again' left it incomplete
  await screen('onboarding-2', async () => {
    await settingsTab(page, 'General')
    await page.getByRole('button', { name: 'Run setup again' }).click()
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByText('Welcome to Tabs')).toBeVisible()
    await dlg.getByRole('button', { name: 'Skip setup', exact: true }).click()
    await expect(dlg).toHaveCount(0)
  })
  // leave the shared worker app as seeded
  await fetch(`${env.url}/api/onboarding/complete`, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } })
  console.log(`DESIGN-PASS ${theme}: failed screens = ${failed.join(', ') || 'none'}`)
})
