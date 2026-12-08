import { test, expect } from '../fixtures'
import { openBotEditor } from '../settingsNav'

test('memory: secrets are refused, an owner note shows at once, and a delete removes it', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string; kind: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01' && a.kind === 'bot')
  if (!bot) throw new Error('Bot 01 missing')
  const post = (text: string) => fetch(`${env.url}/api/memories`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, text }) })

  const secret = await post('My card is 4111 1111 1111 1111')
  expect(secret.status).toBe(400)
  expect(await secret.text()).toContain('looks like a secret')

  const saved = await post('Prefers green tea')
  expect(saved.status).toBe(201)
  await openBotEditor(page, bot.id, 'Memory')
  const mem = page.getByTestId('bot-settings')
  const row = mem.getByRole('listitem').filter({ hasText: 'Prefers green tea' })
  await expect(row).toBeVisible()
  await expect(mem.getByText(/4111/)).toHaveCount(0)

  const list = await (await fetch(`${env.url}/api/memories?agentId=${bot.id}`, { headers: h })).json() as { id: string; text: string }[]
  const line = list.find((l) => l.text === 'Prefers green tea')
  if (!line) throw new Error('note missing from the API list')
  const del = await fetch(`${env.url}/api/memories/${encodeURIComponent(line.id)}`, { method: 'DELETE', headers: h })
  expect(del.ok).toBe(true)
  await page.reload()
  await openBotEditor(page, bot.id, 'Memory')
  await expect(page.getByTestId('bot-settings').getByRole('listitem').filter({ hasText: 'Prefers green tea' })).toHaveCount(0)
})
