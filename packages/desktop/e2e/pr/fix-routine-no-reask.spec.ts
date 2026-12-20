import { expect, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// Real expiry (and the instant repeat denial) is covered at server level: the shared e2e server's 10-minute card TTL can't be shortened here.
// This checks the UI end of it: a routine report carrying the "Skipped" line renders in the Bot's chat.
const MSG = 'Checked mail.\n\nSkipped, nobody answered in time: Run a command.'
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ noReask: { match: 'routine no-reask marker', tool: 'routine_report', input: { message: MSG } }, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('a routine report with a skipped line renders both lines in the Bot chat', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]
  const id = agents.find((a) => a.name === 'Bot 06')!.id
  const res = await fetch(`${env.url}/api/routines`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: id, name: 'No reask', prompt: 'routine no-reask marker', trigger: { kind: 'webhook' } }) })
  expect(res.status).toBe(201)
  const routine = (await res.json()) as { id: string }
  expect((await fetch(`${env.url}/api/routines/${routine.id}/run`, { method: 'POST', headers: h })).status).toBe(200)

  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 06'); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const bubble = page.locator(`${SHOWN_CHAT} .assistant`, { hasText: 'Checked mail.' })
  await expect(bubble).toBeVisible({ timeout: 30_000 })
  await expect(bubble).toContainText('Skipped, nobody answered in time: Run a command.')
})
