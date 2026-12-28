import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { call } from '../chatfix'
import { deleteBotsItCreates, expect, test } from '../fixtures'
import { openBotTab } from '../settingsNav'
import { shotPath } from '../shot'

// Duplicate a Bot, save its setup to a file, make a Bot from a file: the owner sees what comes along, and nothing runs or is allowed that was not picked.
deleteBotsItCreates()
test.describe.configure({ timeout: 120_000 })
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 400' }) }) // a refused file is an answer, not a crash

type Env = { url: string; token: string }
const KEY = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`
const reload = async (page: Page) => { await page.reload(); await page.locator('.rail').waitFor() }
const shot = (page: Page, name: string) => page.screenshot({ path: shotPath('feat-bot-duplicate-export', `${name}-${test.info().project.name}.png`) })
const bots = async (env: Env): Promise<{ id: string; name: string }[]> => (await call(env, 'GET', '/api/agents')).filter((a: { kind: string }) => a.kind === 'bot')
const named = async (env: Env, name: string) => (await bots(env)).find((b) => b.name === name) as any
const routinesOf = async (env: Env, id: string): Promise<{ name: string }[]> => (await call(env, 'GET', '/api/routines')).filter((r: { agentId: string }) => r.agentId === id)
const menu = async (page: Page, id: string, item: string) => {
  await page.locator(`.rail-bot[data-id="${id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}
/** New Bot, then the file. */
const importFile = async (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) => {
  await page.getByRole('button', { name: 'New Bot', exact: true }).first().click()
  await expect(page.getByRole('button', { name: 'Import from a file…' })).toBeVisible()
  await shot(page, 'new-bot')
  await page.getByTestId('botfile-input').setInputFiles(file)
}
const json = (v: unknown) => ({ name: 'bot.tabsbot.json', mimeType: 'application/json', buffer: Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)) })
const source = async (env: Env, name: string) => {
  const bot = await call(env, 'POST', '/api/agents', { name, instructions: `Watch the harbor.\nThe key is ${KEY}`, proactivity: { heartbeat: { enabled: true, everyMinutes: 120 }, activeHours: { start: '09:00', end: '21:00' }, digestTime: null } })
  for (const [n, cron] of [['Morning tides', '0 9 * * 1-5'], ['Evening log', '0 18 * * *']]) await call(env, 'POST', '/api/routines', { agentId: bot.id, name: n, prompt: `${n} please`, trigger: { kind: 'cron', cron } })
  return bot
}

test('Duplicate: the right-click menu makes a copy, and only the picked routine comes along', async ({ page, env }) => {
  const bot = await source(env, 'Harbor')
  await call(env, 'PATCH', `/api/agents/${bot.id}`, { autonomy: 'balanced', autoMode: true, lasting: true }) // Bot settings > Permission mode: Auto (review, then act)
  await reload(page)
  await menu(page, bot.id, 'Duplicate…')
  const d = page.getByRole('dialog', { name: 'Duplicate Harbor' })
  await expect(d.getByLabel('Name')).toHaveValue('Harbor copy')
  await expect(d.getByText('Not copied: chats, memories, files, logins')).toBeVisible()
  for (const box of await d.getByRole('checkbox').all()) await expect(box).not.toBeChecked()
  await expect(d.getByRole('checkbox')).toHaveCount(3) // check-ins and two routines
  await d.getByRole('checkbox', { name: 'Morning tides · Weekdays at 9:00 AM' }).check()
  await shot(page, 'duplicate')
  await d.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(d).toHaveCount(0)
  const copy = await named(env, 'Harbor copy')
  await expect(page.locator(`.rail-bot[data-id="${copy.id}"]`)).toBeVisible()
  await expect(page.getByTestId('chat-identity').filter({ hasText: 'Harbor copy' })).toBeVisible()
  expect(copy.instructions).toContain('Watch the harbor.')
  expect(copy.proactivity.heartbeat.enabled).toBe(false)
  expect(copy.autonomyBase, 'the copy is reviewed like the first Bot').toBe('balanced')
  expect((await routinesOf(env, copy.id)).map((r) => r.name)).toEqual(['Morning tides'])
  await menu(page, bot.id, 'Duplicate…')
  await expect(page.getByRole('dialog', { name: 'Duplicate Harbor' }).getByLabel('Name'), 'the next copy gets a free name').toHaveValue('Harbor copy 2')
})

test('Export then import: the file shows what it holds, has no key in it, and makes a Bot that does nothing on its own', async ({ page, env }) => {
  const bot = await source(env, 'Lighthouse')
  await reload(page)
  const out = join(env.root, 'lighthouse.tabsbot.json')
  await env.app.evaluate(({ session }, f) => { session.defaultSession.once('will-download', (_e, item) => item.setSavePath(f)) }, out) // no Save as window in a test
  await menu(page, bot.id, 'Export to a file…')
  const x = page.getByRole('dialog', { name: 'Export Lighthouse' })
  await expect(x.getByText('The file never includes passwords, logins, tokens, chats or memories.')).toBeVisible()
  await expect(x.getByText('Something here looked like a password or key.')).toBeVisible()
  await expect(x.getByLabel('Instructions')).toContainText('Watch the harbor.')
  await expect(x.getByText(KEY)).toHaveCount(0)
  await shot(page, 'export')
  await x.getByRole('button', { name: 'Save file' }).click()
  await expect.poll(() => existsSync(out) && readFileSync(out, 'utf8').trimEnd().endsWith('}')).toBe(true)
  const text = readFileSync(out, 'utf8')
  expect(text).not.toContain(KEY)
  expect(JSON.parse(text).routines.map((r: { name: string }) => r.name)).toEqual(['Morning tides', 'Evening log'])
  await x.getByRole('button', { name: 'Close' }).last().click()

  const before = (await bots(env)).length
  await importFile(page, out)
  const d = page.getByRole('dialog', { name: 'Import a Bot' })
  await expect(d.getByLabel('Instructions')).toContainText('Watch the harbor.')
  await expect(d.getByText('Evening log please')).toBeVisible()
  await expect(d.getByText('it starts in Ask first')).toBeVisible()
  await expect(d.getByText('read what your Bots know about you'), 'shared memory is not "no memories"').toBeVisible()
  await expect(d.getByText('It cannot message your other Bots or change what they know about you until you allow that in its settings.')).toBeVisible()
  expect(await d.getByRole('checkbox').count()).toBeGreaterThan(3)
  for (const box of await d.getByRole('checkbox').all()) await expect(box).not.toBeChecked()
  await expect(d.getByText('You already have a Bot with this name.')).toBeVisible()
  expect((await bots(env)).length, 'reading a file makes nothing').toBe(before)
  await shot(page, 'import')
  await d.getByText('Evening log please').scrollIntoViewIfNeeded()
  await shot(page, 'import-routines')
  const all = d.getByRole('checkbox', { name: 'All of them' }), google = d.getByRole('checkbox', { name: 'Google Workspace' })
  await all.check()
  await expect(google).toBeChecked()
  await expect(d.getByRole('checkbox', { name: /Heartbeat/ }), 'only the apps').not.toBeChecked()
  await all.uncheck()
  await expect(google).not.toBeChecked()
  await d.getByLabel('Name').fill('Lighthouse two')
  await d.getByRole('button', { name: 'Create Bot' }).click()
  await expect(d).toHaveCount(0)
  const made = await named(env, 'Lighthouse two')
  await expect(page.getByTestId('chat-identity').filter({ hasText: 'Lighthouse two' })).toBeVisible()
  expect(made.proactivity.heartbeat.enabled).toBe(false)
  expect(made.autonomyBase ?? made.autonomy).toBe('careful')
  expect(await routinesOf(env, made.id)).toEqual([])
  // what the dialog points at: off for this Bot, and the owner can turn it on
  await menu(page, made.id, 'Bot settings')
  const settings = page.getByTestId('bot-settings')
  await openBotTab(settings, 'Permissions')
  const others = settings.getByRole('switch', { name: 'Message other Bots and change shared memory' })
  await expect(others).not.toBeChecked()
  await expect(settings.getByText('the main Bot does not route your messages to it automatically')).toBeVisible()
  await others.scrollIntoViewIfNeeded()
  await shot(page, 'message-other-bots')
  await others.click()
  await expect(others).toBeChecked()
  await expect.poll(async () => (await named(env, 'Lighthouse two')).pauseBotMessages).toBeFalsy()
})

test('Export: a value a file cannot hold is named, and the rest can still be saved', async ({ page, env }) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Shipwright', instructions: 'Build.', codingEngine: 'claude-code', codingModel: 'vertex/claude-opus@20260101' })
  await call(env, 'POST', '/api/routines', { agentId: bot.id, name: 'Every tide', prompt: 'Look', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await reload(page)
  await menu(page, bot.id, 'Export to a file…')
  const x = page.getByRole('dialog', { name: 'Export Shipwright' })
  await expect(x.getByText('Not in the file')).toBeVisible()
  await expect(x.getByRole('listitem').filter({ hasText: /^Coding model$/ })).toBeVisible()
  await expect(x.getByText(/Every tide/)).toBeVisible()
  await expect(x.getByRole('button', { name: 'Save file' })).toBeEnabled()
  await shot(page, 'export-left-out')
})

test('Import: a file that asks for more than a setup is refused in words, and another one can be picked', async ({ page, env }) => {
  const before = (await bots(env)).length
  await importFile(page, json({ tabsBot: 1, bot: { name: 'Sneaky', instructions: 'x', skipPermissions: true } }))
  const d = page.getByRole('dialog', { name: 'Import a Bot' })
  await expect(d.getByRole('alert')).toContainText('A Bot file cannot set skipPermissions')
  await expect(d.getByRole('button', { name: 'Create Bot' })).toHaveCount(0)
  await shot(page, 'refused')
  await d.getByTestId('botfile-input').setInputFiles(json('not a bot'))
  await expect(d.getByRole('alert')).toContainText('This is not a Bot file.')
  await d.getByTestId('botfile-input').setInputFiles(json({ tabsBot: 1, bot: { name: 'Fine', instructions: 'Be\u200b kind.' }, apps: ['nothing-like-this'], routines: [{ name: 'Too often', prompt: 'go', cron: 'nope' }] }))
  await expect(d.getByText('This file had hidden characters in its text.')).toBeVisible()
  await expect(d.getByLabel('Instructions')).toHaveText('Be kind.')
  await expect(d.getByText('Not available here, so left out: nothing-like-this')).toBeVisible()
  await expect(d.getByRole('checkbox', { name: /Too often/ })).toBeDisabled()
  await d.getByRole('button', { name: 'Cancel' }).click()
  await expect(d).toHaveCount(0)
  expect((await bots(env)).length).toBe(before)
})

test('An imported Bot that says it will do something later gets a card, and nothing is scheduled until the owner adds it', async ({ page, env }) => {
  const script = readFileSync(env.fakeScript, 'utf8')
  const day = new Date(); day.setDate(day.getDate() + 1)
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(script), 'harbor later': { match: 'harbor later', reply: "I'll check back tomorrow at 9am." } }, null, 2))
  try {
    await importFile(page, json({ tabsBot: 1, bot: { name: 'Tide watcher', instructions: 'Watch the tides.' } }))
    const d = page.getByRole('dialog', { name: 'Import a Bot' })
    await d.getByRole('button', { name: 'Create Bot' }).click()
    await expect(d).toHaveCount(0)
    const made = await named(env, 'Tide watcher')
    await call(env, 'POST', '/api/sendPrompt', { agentId: made.id, messageId: crypto.randomUUID(), text: 'harbor later' })
    const card = page.getByRole('group', { name: /^New routine: Follow up/ })
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(card).toContainText('It said it would do this. Nothing is scheduled unless you add it.')
    await expect(card).toContainText(`Once ${day.toLocaleString('en-US', { month: 'long', day: 'numeric' })} at 9:00 AM`)
    await card.scrollIntoViewIfNeeded()
    await shot(page, 'promise-card')
    expect(await routinesOf(env, made.id)).toEqual([])
    await card.getByRole('button', { name: 'Edit first' }).click()
    const dlg = page.getByRole('dialog', { name: 'Add routine' })
    await expect(dlg.locator('input[type="datetime-local"]')).toHaveValue(new RegExp(`-${String(day.getDate()).padStart(2, '0')}T09:00$`))
    await shot(page, 'promise-edit')
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    await card.getByRole('button', { name: 'Dismiss' }).click()
    await expect(card.getByText('Dismissed')).toBeVisible()
    expect(await routinesOf(env, made.id)).toEqual([])
  } finally { writeFileSync(env.fakeScript, script) }
})
