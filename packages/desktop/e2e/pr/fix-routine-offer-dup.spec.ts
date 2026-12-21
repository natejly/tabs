import { deleteBotsItCreates, expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

deleteBotsItCreates()

// A turn where the Bot makes the routine itself must not be followed by a "New routine" suggestion for the same ask.
const SCRIPT = {
  'dup made': { match: 'zzmade', final: 'All set, finished.', steps: [{ tool: 'routine_create', input: { name: 'Daily changelog', prompt: 'Write the changelog for the repo and send it.', cron: '0 8 * * *' } }] },
  'dup plain': { match: 'zzplain', reply: 'All set, finished.' },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...SCRIPT }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const api = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  expect(r.ok, `${method} ${path}`).toBe(true)
  return r.json() as Promise<any>
}
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
}

test('a turn that created a routine shows no suggestion card; a plain repeated ask still does', async ({ page, env }) => {
  const call = api(env)
  const made = await call('POST', '/api/agents', { name: 'Dup Maker' })
  await call('PATCH', `/api/agents/${made.id}`, { approvalModes: { automation_write: 'always-allow' } })
  const plain = await call('POST', '/api/agents', { name: 'Dup Plain' })

  await openBot(page, 'Dup Maker')
  await call('POST', '/api/sendPrompt', { agentId: made.id, messageId: crypto.randomUUID(), text: 'zzmade write the changelog daily' })
  await expect(page.getByText('All set, finished.')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await call('GET', `/api/routines?agentId=${made.id}`)).length).toBe(1)
  await page.waitForTimeout(1500)
  expect(await call('GET', `/api/suggestions?agentId=${made.id}`)).toEqual([])
  await expect(page.getByRole('group', { name: /New routine/ })).toHaveCount(0)

  await call('POST', '/api/sendPrompt', { agentId: plain.id, messageId: crypto.randomUUID(), text: 'zzplain write the changelog weekly' })
  await expect.poll(async () => (await call('GET', `/api/suggestions?agentId=${plain.id}`)).length, { timeout: 30_000 }).toBe(1)
  expect((await call('GET', `/api/suggestions?agentId=${plain.id}`))[0].payload).toMatchObject({ name: 'Zzplain write the changelog', cron: '0 9 * * 1' })
})
