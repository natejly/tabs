import { test, expect } from '../fixtures'

test('⌘K searches files and memory in grouped sections; arrow + Enter opens in place', async ({ page, env }) => {
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = await (await fetch(`${env.url}/api/agents`, { headers })).json() as { id: string; name: string; kind: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01' && a.kind === 'bot')!
  const saved = await fetch(`${env.url}/api/memories`, { method: 'POST', headers, body: JSON.stringify({ agentId: bot.id, text: 'Quokka smoothie is the favourite' }) })
  if (!saved.ok) throw new Error(`memory: ${saved.status} ${await saved.text()}`)
  await fetch(`${env.url}/api/files`, { method: 'POST', headers, body: JSON.stringify({ agentId: bot.id, name: 'quokka-plan.md', text: '# Quokka plan' }) })

  await page.keyboard.press('ControlOrMeta+k')
  const pal = page.locator('.palette')
  await pal.locator('input').fill('quokka')
  await expect(pal.locator('.palette-label', { hasText: 'Files' })).toBeVisible()
  await expect(pal.locator('.palette-label', { hasText: 'Memory' })).toBeVisible()
  await expect(pal.getByRole('option', { name: /Quokka smoothie/ })).toBeVisible()

  await page.keyboard.press('ArrowDown')
  await expect(pal.getByRole('option').first()).toHaveAttribute('aria-selected', 'false')
  await pal.locator('input').press('Escape')

  await page.keyboard.press('ControlOrMeta+k')
  await pal.locator('input').fill('quokka smoothie')
  const mem = pal.getByRole('option', { name: /Quokka smoothie/ })
  await expect(mem).toBeVisible()
  await mem.hover()
  await page.keyboard.press('Enter')
  await expect(pal).toHaveCount(0)
  await expect(page.locator('[id^="memory-"]', { hasText: 'Quokka smoothie' })).toBeVisible()
})
