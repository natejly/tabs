import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
async function api(env: Env, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const noGrid = async (page: import('@playwright/test').Page) => {
  await expect(page.getByTestId('starter-cards')).toHaveCount(0)
  await expect(page.getByText('What can I do for you?')).toHaveCount(0)
  await expect(page.getByText('Pick a starter or type your own')).toHaveCount(0)
}

test('a new Bot greets in its own chat, and a cleared chat shows nothing at all', async ({ page, env }) => {
  const bot = await api(env, 'POST', '/api/agents', { name: 'Greeter Gus', instructions: 'Helps plan trips' })
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
    await expect(page.getByPlaceholder('Message Greeter Gus…')).toBeVisible()
    await noGrid(page)
    // The greeting is a real assistant message (model line, or the template when no model answers), never an owner message.
    await expect.poll(async () => (await api(env, 'GET', `/api/agents/${bot.id}/transcript?limit=50`)).entries.map((e: any) => e.body.kind), { timeout: 20_000 }).toContain('assistant_text')
    const kinds = (await api(env, 'GET', `/api/agents/${bot.id}/transcript?limit=50`)).entries.map((e: any) => e.body.kind)
    expect(kinds).not.toContain('user_message')
    await expect(page.getByRole('log', { name: 'Conversation' })).toContainText('?')

    await api(env, 'POST', `/api/agents/${bot.id}/fresh`) // /clear
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
    await expect(page.getByPlaceholder('Message Greeter Gus…')).toBeVisible()
    await page.waitForTimeout(800)
    await noGrid(page)
    await expect(page.getByRole('log', { name: 'Conversation' }).getByRole('article')).toHaveCount(0)
    await expect(page.locator('.composer textarea')).toHaveValue('') // the composer is untouched
  } finally { await api(env, 'DELETE', `/api/agents/${bot.id}`) }
})

test('an empty crew chat has no starter grid either', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  const ids = ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).filter((a) => /^Bot 0[1-3]$/.test(a.name)).map((a) => a.id)
  const crew = await api(env, 'POST', '/api/crews', { name: 'No Grid Crew', memberIds: ids.slice(0, 2) })
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail').locator(`[data-id="${crew.id}"]`).first().click()
    await expect(page.locator('.composer textarea')).toBeVisible()
    await page.waitForTimeout(800)
    await noGrid(page)
  } finally { await api(env, 'DELETE', `/api/crews/${crew.id}`).catch(() => {}) }
})
