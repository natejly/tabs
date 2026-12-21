import { deleteBotsItCreates, expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'
import { openSettingsPage } from '../settingsNav'

// Sensible defaults: a new Bot starts with every tool (its own computer included), Bot replies are bubbles, and tool rows are hidden until the owner turns them on.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
deleteBotsItCreates()

const hdr = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const get = async <T,>(env: { url: string; token: string }, path: string) => (await (await fetch(env.url + path, { headers: hdr(env) })).json()) as T

test('Bot chat at the product defaults: the reply is a bubble and the tool row is hidden', async ({ page, env }) => {
  test.setTimeout(120_000)
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sd-quick': { match: 'sensible quick', tool: '', input: {}, steps: [{ tool: 'calendar_list', input: {} }], final: 'Sensible defaults finished.' } }, null, 2))
  const put = (body: Record<string, unknown>) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr(env), body: JSON.stringify(body) })
  try {
    await put({ showBotToolCalls: false }) // the product default; this suite's server is seeded with tool rows shown
    expect((await get<{ messageBubbles: string }>(env, '/api/settings')).messageBubbles).toBe('on') // untouched by the seed
    await openBotChat(page, 'Bot 13')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('sensible quick'); await box.press('Enter')
    const reply = page.locator(`${SHOWN_CHAT} .transcript.bubbles .bub.bub-agent`).filter({ hasText: 'Sensible defaults finished.' })
    await expect(reply).toBeVisible({ timeout: 30_000 })
    await expect(page.locator(`${SHOWN_CHAT} .bub.bub-user`).filter({ hasText: 'sensible quick' })).toBeVisible()
    await expect(page.locator(`${SHOWN_CHAT} .bot-fold`)).toHaveCount(0)
    await openSettingsPage(page, 'Chat')
    const sw = page.getByRole('switch', { name: 'Show tool calls in Bot chats' })
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await sw.click() // one switch brings them back, for turns already in the chat too
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await page.locator('.settings-scrim').click({ position: { x: 4, y: 4 } }) // Settings is a modal: close it before the palette
    await expect(page.locator('.settings-scrim')).toHaveCount(0)
    await openBotChat(page, 'Bot 13')
    await expect(page.locator(`${SHOWN_CHAT} .bot-fold`).first()).toBeVisible()
  } finally { writeFileSync(env.fakeScript, before); await put({ showBotToolCalls: true }) }
})

test('New Bot: every tool starts checked and the Bot is created with everything', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('New bot'); await page.locator('.palette').getByRole('option', { name: /New bot/i }).first().click()
  const dialog = page.getByRole('dialog', { name: /New Bot/ })
  await expect(dialog).toBeVisible()
  await page.getByRole('button', { name: /Skip, I'll fill it in/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('Everything Bot')
  const picks = dialog.getByRole('group', { name: 'Tools' }).getByRole('checkbox')
  expect(await picks.count()).toBeGreaterThanOrEqual(8)
  for (const box of await picks.all()) await expect(box).toBeChecked() // Gmail, Messages and Logins too: nothing is keyword-driven any more
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()

  const bot = (await get<{ id: string; name: string; plugins: string[] }[]>(env, '/api/agents')).find((a) => a.name === 'Everything Bot')!
  expect(bot).toBeTruthy()
  const apps = await get<{ id: string; defaultOn?: boolean; alwaysOn?: boolean }[]>(env, '/api/apps')
  const offForNew = apps.filter((a) => !a.alwaysOn && a.defaultOn === false).map((a) => a.id)
  expect(offForNew.filter((id) => !id.startsWith('mcp:'))).toEqual([]) // only catalog connections nobody has connected yet say "Off for new Bots"
  for (const id of ['botcomputer', 'computer', 'mac', 'google', 'imessage', 'meetings', 'vault', 'claude-code']) expect(bot.plugins, id).toContain(id)
  for (const a of apps.filter((x) => !x.alwaysOn && !offForNew.includes(x.id))) expect(bot.plugins, a.id).toContain(a.id)
})
