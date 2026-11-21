import { test, expect } from '../fixtures'
import { openBotEditor } from '../settingsNav'

test('memory settings shows search, source and date; no conflict or summary sections', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; name: string; kind: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01' && a.kind === 'bot')
  if (!bot) throw new Error('Bot 01 missing')
  const saved = await fetch(`${env.url}/api/memories`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: bot.id, text: 'Prefers oat milk' }),
  })
  if (!saved.ok) throw new Error(`memory: ${saved.status} ${await saved.text()}`)

  await openBotEditor(page, bot.id, 'Memory') // per-Bot memory is the Memory tab of the Bot editor
  const mem = page.getByRole('dialog', { name: 'Edit Bot' })
  const row = mem.getByRole('listitem').filter({ hasText: 'Prefers oat milk' })
  await expect(row).toBeVisible()
  await expect(row).toContainText(/\d{4}-\d{2}-\d{2}/)
  await expect(row).toContainText('owner')

  await mem.getByLabel('Search memories').fill('oat')
  await expect(row).toBeVisible()
  await mem.getByLabel('Search memories').fill('no-such-memory')
  await expect(mem.getByText('No match').first()).toBeVisible()
  await expect(row).toHaveCount(0)

  await expect(mem.getByRole('region', { name: 'Conflicts' })).toHaveCount(0) // the Conflicts list was removed from the Memory tab (7db226bb)
  await expect(mem.getByRole('region', { name: 'Summaries' })).toHaveCount(0)
  await expect(mem.getByText('Keep which?')).toHaveCount(0)
})
