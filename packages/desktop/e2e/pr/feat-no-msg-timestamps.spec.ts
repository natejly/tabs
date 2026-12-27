import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const CLOCK = /\b\d{1,2}:\d{2}\s?(AM|PM)?\b/i
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.getByRole('option', { name: new RegExp(`^${name}`) }).first().click() // by name: a chat hit that mentions "crew" ranks above the crew itself
  await expect(page.locator(`.composer textarea[placeholder^="Message ${name}"]`)).toBeVisible() // a Main chat (#828) is already open: wait for this Bot's own composer
}

/** No time on screen, and no row-wide tooltip with it either (the system draws that over the bubble's words): it is only in the action bar of the message you hover. Option+Up still jumps. */
async function expectNoTimes(page: Page, scope: Locator) {
  await expect(scope.locator('.msg-time')).toHaveCount(0)
  await expect(scope.locator('.transcript time:not(.reaction-time)')).toHaveCount(0)
  const rows = scope.locator('[data-nav-msg]')
  expect(await rows.count()).toBeGreaterThanOrEqual(2)
  for (const row of await rows.all()) await expect(row).not.toHaveAttribute('title', /.+/)
  const last = rows.last(), bar = last.locator('.reaction-bar')
  await composer(page).hover() // off the messages: a press above can leave the pointer on one
  await expect(bar).toHaveCSS('opacity', '0')
  await last.locator('.md').first().hover()
  await expect(bar).toHaveCSS('opacity', '1')
  await expect(bar.locator('time')).toHaveText(CLOCK)
  await composer(page).hover()
  await expect(bar).toHaveCSS('opacity', '0')
  // outside message bodies (the fake model echoes its prompt, which carries a clock)
  const chrome = await scope.locator('.transcript').evaluate((el) => { const c = el.cloneNode(true) as HTMLElement; c.querySelectorAll('.md, .reaction-time').forEach((n) => n.remove()); return c.textContent ?? '' })
  expect(chrome).not.toMatch(CLOCK)
  await composer(page).click(); await composer(page).fill('')
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator(`${SHOWN_CHAT} .msg-flash`)).toHaveCount(1)
}

test.describe('no per-message timestamps', () => {
  test('main chat', async ({ page }) => {
    await openBot(page, 'Bot 10')
    await send(page, 'plain hello')
    await expect(page.locator(`${SHOWN_CHAT} .assistant .md`, { hasText: 'plain hello' }).last()).toBeVisible({ timeout: 20_000 })
    await expectNoTimes(page, page.locator(SHOWN_CHAT))
  })

  test('crew chat', async ({ page }) => {
    await openBot(page, 'Crew')
    const crew = page.getByRole('region', { name: /^Crew/ })
    await expect(crew).toBeVisible()
    await send(page, 'crew hello')
    await expect(crew.locator('.assistant .md', { hasText: 'crew hello' }).last()).toBeVisible({ timeout: 20_000 })
    await expectNoTimes(page, crew)
  })


  test('routine tag', async ({ page, env }) => {
    const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
    const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
    const entries = [{ seq: 1, updatedSeq: 1, entryId: 'rr', agentId: env.throwaway, sessionId, createdAt: Date.now(), body: { kind: 'routine_report', routineId: 'r1', name: 'Reminder', text: 'Stretch' } }]
    await page.addInitScript(({ id, entries }) => {
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
        return orig(input, init)
      }
    }, { id: env.throwaway, entries })
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    const tag = page.locator(`${SHOWN_CHAT} .msg-tag`)
    await expect(tag).toHaveText('Reminder') // the app draws a clock icon, not the emoji (docs/ui-rules.md, #1251)
    await expect(tag.locator('svg')).toHaveCount(1)
    await expect(tag).toHaveAttribute('title', /\d{1,2}:\d{2}/)
  })
})
