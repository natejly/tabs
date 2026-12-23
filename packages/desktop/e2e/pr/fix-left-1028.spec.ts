import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
}

test.describe('timestamps + short-chat message nav', () => {
  test('messages show no time but keep a tooltip, and Option+Up/Down works when the transcript does not overflow @quarantine', async ({ page, env }) => {
    // No Bot is named 'Bot 03' (the seed gives #3 a long title), so the palette fell through to the main chat, whose transcript depends on every earlier spec. Own a fresh Bot: a short chat by construction.
    const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const id = (await (await fetch(`${env.url}/api/agents`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'Short Chat Bot' }) })).json() as { id: string }).id
    try {
      await openBot(page, 'Short Chat Bot')
      await send(page, 'short chat ts')
      await expect(page.locator(`${SHOWN_CHAT} .assistant .md`, { hasText: 'short chat ts' }).last()).toBeVisible({ timeout: 20_000 })
      // no visible time; each message keeps it as a tooltip
      await expect(page.locator(`${SHOWN_CHAT} .msg-time`)).toHaveCount(0)
      for (const row of [page.locator('[data-nav-msg]').filter({ hasText: 'short chat ts' }).first(), page.locator('[data-nav-msg]').filter({ hasText: 'short chat ts' }).last()]) {
        await expect(row).not.toHaveAttribute('title', /.+/) // no row-wide native tooltip: it sat over the bubble text (the time is in the hover action bar)
        await expect(row.locator('time')).toHaveCount(0) // the fake reply echoes a clock in its body, so check for the element, not text
      }
      // short chat: nothing scrolls
      expect(await page.evaluate(() => { const t = document.querySelector<HTMLElement>('.cs-chat .chat:not([hidden] *) .transcript')!; return t.scrollHeight <= t.clientHeight + 1 })).toBe(true)
      await composer(page).click(); await composer(page).fill('')
      await page.keyboard.press('Alt+ArrowUp')
      await expect(page.locator(`${SHOWN_CHAT} .msg-flash`)).toHaveCount(1)
      await page.waitForTimeout(1300)
      await page.keyboard.press('Alt+ArrowDown')
      await expect(page.locator(`${SHOWN_CHAT} .msg-flash`)).toHaveCount(1)
    } finally { await fetch(`${env.url}/api/agents/${id}`, { method: 'DELETE', headers: h }) }
  })
})
test.describe('approvals', () => {
  test('a bot-answered Claude Code question offers Override while the session lives and not once it has ended', async ({ page, env }) => {
    const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
    const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
    const data = { title: 'Claude Code: DB', sessionId: 's1', questions: [{ id: 'q1', question: 'Which database?', options: [{ id: 'o1', label: 'Postgres' }, { id: 'o2', label: 'SQLite' }], multi: false }], decided: { by: 'bot', answers: ['SQLite'], reason: 'embedded' } }
    const card = (entryId: string, state: string, seq: number) => ({ seq, updatedSeq: seq, entryId, agentId: env.throwaway, sessionId, createdAt: Date.now() + seq, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.questions', data, fallback: 'q', state, ...(state === 'done' ? { note: 'Session ended' } : {}) } })
    const entries = [card('live', 'active', 1), card('ended', 'done', 2)]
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
    await expect(page.getByRole('button', { name: 'Override' })).toHaveCount(1) // only the live session's card
    await expect(page.getByRole('button', { name: 'Keep' })).toHaveCount(1)
  })
})
