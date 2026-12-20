import { deleteBotsItCreates, expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

// Surfaces reworked after AffectUI's agent components, in our own look: "Thought for Ns", Copy that turns into a check,
// tool rows with copyable input/output, numbered choice cards answered with 1-9.

const gallery = async (page: Page) => {
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  await expect(page.locator('#chat-states')).toBeVisible()
}

// The gallery has no rail: put the app back for the next test's setup (it waits for .rail).
test.afterEach(async ({ page }) => {
  if (await page.evaluate(() => location.hash === '#chat-states')) { await page.evaluate(() => { location.hash = '' }); await page.reload(); await page.locator('.rail').waitFor() }
})

test('thinking: "Thinking" while it streams, "Thought for 12s" once done', async ({ page }) => {
  await gallery(page)
  await expect(page.locator('section[data-state="thinking-streaming"] .thinking-label')).toHaveText('Thinking')
  await expect(page.locator('section[data-state="thinking-done"] .thinking-label')).toHaveText('Thought for 12s')
})

test('message bar: Copy is one click and turns into a check', async ({ page }) => {
  await gallery(page)
  const sec = page.locator('section[data-state="message-assistant"]')
  await sec.locator('.msg').first().hover()
  const copy = sec.getByRole('button', { name: 'Copy', exact: true })
  await expect(copy).toBeVisible()
  await copy.click()
  await expect(sec.getByRole('button', { name: 'Copied' })).toBeVisible()
  await expect(sec.locator('.reaction-bar')).toHaveClass(/open/) // the bar stays lit while the check shows
  await expect(sec.getByRole('button', { name: 'Copy', exact: true })).toBeVisible({ timeout: 3000 }) // and goes back
  await sec.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toHaveCount(0) // not twice
  await page.keyboard.press('Escape')
})

test('tool row: input and output each have their own Copy', async ({ page }) => {
  await gallery(page)
  const sec = page.locator('section[data-state="tool-card-long-command"]')
  await sec.locator('.tool-head').first().click()
  const copyIn = sec.getByRole('button', { name: 'Copy input' })
  await expect(copyIn).toBeVisible()
  await copyIn.click()
  await expect(sec.getByRole('button', { name: 'Copied' })).toBeVisible()
})

const ENTRIES = {
  'pick demo': { match: 'pick demo', tool: '', input: {}, steps: [
    { tool: 'ask_owner', input: { title: 'Which venue?', options: [{ id: 'a', label: 'The boathouse' }, { id: 'b', label: 'The barn' }, { id: 'c', label: 'The garden' }] } },
  ] },
}
let before = ''
test.describe('choice card', () => {
  test.beforeEach(async ({ env }) => {
    before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
  })
  test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })
  deleteBotsItCreates()
  test('numbered options; a number key answers the newest card, but not while typing', async ({ page, env }) => {
    const made = await fetch(`${env.url}/api/agents`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Pick Bot' }) })
    expect(made.ok).toBe(true)
    await page.reload(); await page.locator('.rail').waitFor()
    await openBotChat(page, 'Pick Bot')
    const box = page.getByRole('textbox', { name: 'Message' })
    for (let i = 0; i < 4; i++) {
      await box.fill('pick demo'); await box.press('Enter')
      if (await page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: 'pick demo' }).first().waitFor({ timeout: 2500 }).then(() => true, () => false)) break
    }
    const card = page.locator(`${SHOWN_CHAT} .wg-choice[data-active]`)
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(card.locator('.wg-option')).toHaveCount(3)
    await expect(card.locator('.wg-option').nth(1)).toContainText('2')
    await expect(card.locator('.wg-option').nth(1)).toContainText('The barn')
    // typing a digit in the composer is text, not an answer
    await box.focus(); await page.keyboard.press('2')
    await expect(box).toHaveValue('2')
    await expect(card).toBeVisible()
    await box.fill('')
    await shownChat(page).transcript.click({ position: { x: 5, y: 5 } }) // focus off the composer
    await page.keyboard.press('2')
    await expect(page.locator(`${SHOWN_CHAT} .wg-choice[data-active]`)).toHaveCount(0, { timeout: 10_000 })
  })
})
