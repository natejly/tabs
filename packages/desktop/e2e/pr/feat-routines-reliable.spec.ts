import { readFileSync, writeFileSync } from 'node:fs'
import { deleteBotsItCreates, expect, openBotChat, test } from '../fixtures'
import { shotPath } from '../shot'

// A failed run leaves a card with a button where the owner sees it. The routine's own view shows what its runs used.
deleteBotsItCreates()

test('a failed routine offers Run now on its card, and its view shows usage', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown): Promise<any> =>
    (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()
  const bot = await call('POST', '/api/agents', { name: 'Routine Bot' })
  const settings = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...settings, reviewerModel: 'openai:gpt-5' }) // the Background model: the Bot's plan model cannot run unattended
  const r = await call('POST', '/api/routines', { agentId: bot.id, name: 'Order digest', prompt: 'zz-reliable digest', trigger: { kind: 'cron', cron: '0 9 * * 1' } })
  const last = async () => (await call('GET', `/api/routines?agentId=${bot.id}`))[0]?.lastResult?.outcome
  await call('POST', `/api/routines/${r.id}/run`)
  await expect.poll(last, { timeout: 20_000 }).toBe('quiet')

  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ reliable: { match: 'zz-reliable', tool: 'none', input: {}, failWith: 'bad request' }, ...JSON.parse(before) }))
    await call('POST', `/api/routines/${r.id}/run`)
    await expect.poll(last, { timeout: 20_000 }).toBe('error')
  } finally { writeFileSync(env.fakeScript, before) }

  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, 'Routine Bot')
  await expect(page.getByText('Order digest did not run: it failed').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Run now', exact: true }).last()).toBeVisible()
  await page.screenshot({ path: shotPath('routines-reliable', 'card.png') })

  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('>Routines')
  await page.getByRole('option', { name: 'Routines', exact: true }).click()
  await page.getByRole('button', { name: 'Order digest', exact: true }).first().click()
  const view = page.getByRole('dialog', { name: 'Order digest' })
  await expect(view.getByRole('heading', { name: 'Usage' })).toBeVisible()
  await expect(view.getByText('Last 30 days')).toBeVisible()
  await expect(view.getByText(/Anthropic key|tokens/).first()).toBeVisible()
  await page.screenshot({ path: shotPath('routines-reliable', 'usage.png') })
  await call('PUT', '/api/settings', settings)
})
