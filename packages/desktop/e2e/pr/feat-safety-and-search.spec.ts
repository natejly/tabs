import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'

// A turn that would end on a change nobody checked gets one note to check it: the owner sees the follow-up, never the note.
const HINT = 'save my packing list'

test('an unchecked write is checked once before the turn ends', async ({ env, page }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const api = async (method: string, path: string, body?: unknown) => (await fetch(`${env.url}${path}`, { method, headers: h, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  const add = { match: HINT, steps: [{ tool: 'tool_search', input: { query: 'file_create' } }, { tool: 'file_create', input: { name: 'packing.md', text: 'socks' } }], final: 'Saved the list.' }
  writeFileSync(env.fakeScript, JSON.stringify(Array.isArray(script) ? [...script, add] : { ...script, packing: add }))
  const main = ((await api('GET', '/api/agents')) as { id: string; isMain?: boolean }[]).find((b) => b.isMain)!
  await page.locator(`.rail-tile[data-id="${main.id}"]`).first().click()

  await api('POST', '/api/sendPrompt', { agentId: main.id, text: HINT, messageId: crypto.randomUUID() })
  await expect(page.getByText('Saved the list.', { exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Checked.', { exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/have not checked it/)).toHaveCount(0)
  await page.screenshot({ path: shotPath('safety-and-search', 'checked.png') })
})
