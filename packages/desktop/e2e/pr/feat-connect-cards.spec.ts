import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// Ask a Bot for something that needs an unconnected app (scripted fake model calls `suggest` for Google): exactly one Connect card, no setup prose.
// And the first-run wizard's "Connect your apps" step shows and can be skipped. Fake provider only; nothing connects to Google.
type Env = { url: string; token: string; fakeScript: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const script = (file: string, extra: Record<string, unknown>) => {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(shownChat(page).box).toBeVisible()
}
const send = async (page: Page, text: string) => {
  const box = shownChat(page).box
  await box.fill(text)
  await box.press('Enter')
}
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })

deleteBotsItCreates()

test('asking for an unconnected app shows exactly one Connect card, again later still one, and no setup prose', async ({ page, env }) => {
  const restore = script(env.fakeScript, { connectGoogle: { match: 'connect-card google please', tool: 'suggest', input: { kind: 'integration', pluginId: 'google', reason: 'needed' } } })
  try {
    await openBot(page, 'Bot 02')
    await send(page, 'connect-card google please')
    const card = page.locator(`${SHOWN_CHAT} .transcript`).getByRole('button', { name: /^(Turn on and connect|Connect)$/ })
    await expect(card).toHaveCount(1, { timeout: 20_000 })
    await expect(page.locator(`${SHOWN_CHAT} .transcript`)).toContainText('Connect Google')
    await send(page, 'connect-card google please')
    const bots = (await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]
    const asks = async () => ((await call(env, 'GET', `/api/agents/${bots.find((b) => b.name === 'Bot 02')!.id}/transcript?limit=100`)).entries as { body: { kind: string; name?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'suggest').length
    await expect.poll(asks, { timeout: 30_000 }).toBe(2) // the second ask really ran
    await expect(card).toHaveCount(1) // re-asking refreshes the card, it never adds another
    await expect(page.locator(`${SHOWN_CHAT} .transcript`)).not.toContainText('boathouse://')
    await expect(page.locator(`${SHOWN_CHAT} .transcript`)).not.toContainText('Settings › Connections')
  } finally { restore() }
})

test('the setup wizard has a skippable "Connect your apps" step before "Meet your first Bot"', async ({ page, env, boot }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  await call(env, 'POST', '/api/onboarding/progress', { step: 'apps' })
  await boot()
  try {
    await expect(dlg(page)).toBeVisible()
    await expect(dlg(page).getByRole('heading', { name: 'Connect your apps' })).toBeVisible()
    await expect(dlg(page).getByText('Step 4 of 5')).toBeVisible()
    await dlg(page).getByRole('button', { name: 'Do this later' }).click()
    await expect(dlg(page).getByLabel('Bot name')).toBeVisible() // next: Meet your first Bot
    await expect.poll(async () => (await call(env, 'GET', '/api/onboarding')).wizardSkipped).toContain('apps')
  } finally { await call(env, 'POST', '/api/onboarding/complete') }
})
