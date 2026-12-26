import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

// A Bot opens tabs beside the chat with show_tab: in front for the Bot on screen, waiting in the strip (with a toast) for another Bot.
const HINT = 'show me the coding panel'

test('a Bot opens a panel as a tab, and another Bot\'s tab does not take the screen', async ({ env, page }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const api = async (method: string, path: string, body?: unknown) => (await fetch(`${env.url}${path}`, { method, headers: h, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  const add = { match: HINT, steps: [{ tool: 'tool_search', input: { query: 'show_tab' } }, { tool: 'show_tab', input: { what: 'panel', ref: 'Library' } }], final: 'There it is.' }
  writeFileSync(env.fakeScript, JSON.stringify(Array.isArray(script) ? [...script, add] : { ...script, showtab: add }))
  const bots = (await api('GET', '/api/agents')) as { id: string; name: string; isMain?: boolean }[]
  const main = bots.find((b) => b.isMain)!, other = bots.find((b) => b.id !== main.id)!
  await page.locator(`.rail-tile[data-id="${main.id}"]`).first().click()

  await api('POST', '/api/sendPrompt', { agentId: main.id, text: HINT, messageId: crypto.randomUUID() })
  const tab = page.getByRole('tab', { name: /Library/ })
  await expect(tab).toHaveCount(1, { timeout: 20_000 })
  await expect(tab).toHaveAttribute('aria-selected', 'true')

  await api('POST', '/api/sendPrompt', { agentId: other.id, text: HINT, messageId: crypto.randomUUID() })
  await expect(page.getByText(new RegExp(`${other.name}.*opened Library`))).toBeVisible({ timeout: 20_000 })
})
