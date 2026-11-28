import { deleteBotsItCreates, expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

deleteBotsItCreates()

// Friction r3 #1-#4 (routines) and #9 (something is waiting).
const NEED = { 'rwr3-need': { match: 'rwr3 need', tool: 'box_write_file', input: { path: 'rwr3.txt', content: 'hello' } } }
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...NEED }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

/** Open a Bot's chat through the palette (the rail re-renders while Bots load, so a tile click detaches). */
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}

/** Cmd+I toggles the Details pane and the choice is remembered, so only press it when the pane is closed. */
const openDetails = async (page: Page) => {
  const pane = page.getByRole('region', { name: 'Details' })
  if (!(await pane.isVisible())) await page.keyboard.press('ControlOrMeta+Shift+i') // ⌘⇧I is Details; ⌘I shows the Stage with a New tab
  await expect(pane).toBeVisible()
  return pane
}

const api = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  expect(r.ok, `${method} ${path}`).toBe(true)
  return r.json() as Promise<any>
}

test('routines: Add routine from Details, own dialog, detail view, Run now feedback and history', async ({ page, env }) => {
  const call = api(env)
  const bot = await call('POST', '/api/agents', { name: 'Routine Bot' })
  await openBot(page, 'Routine Bot')
  const pane = await openDetails(page)

  await test.step('#2 the empty state offers Add routine, one click to the form', async () => {
    await expect(pane.getByRole('button', { name: 'Add routine' }).first()).toBeVisible() // no empty-state sentence any more: the Details pane just offers the button (Details embeds Bot settings, #1230, so it can show twice)
    await pane.getByRole('button', { name: 'Add routine' }).first().click()
    const dlg = page.getByRole('dialog', { name: 'Add routine' })
    await expect(dlg).toBeVisible()
    // #3 its own Save/Cancel; the Bot's Delete and the Bot editor are nowhere near
    await expect(dlg.getByRole('button', { name: 'Save' })).toBeVisible()
    await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeVisible()
    await expect(dlg.getByRole('button', { name: 'Delete' })).toHaveCount(0)
    await expect(page.getByText('Edit Bot')).toHaveCount(0)
    await dlg.getByLabel('Name').fill('Morning brief')
    await dlg.getByLabel('What should the Bot do?').fill('Summarize my day')
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(pane.getByText('Morning brief')).toBeVisible()
  })

  await test.step('#4 cards: no repeated sentence, title is a button, controls are siblings', async () => {
    await expect(pane.getByText('Your Bot does these on its own and tells you the result.')).toHaveCount(1)
    await expect(pane.locator('.routine-item[role="button"]')).toHaveCount(0)
    await expect(pane.locator('.routine-item button.routine-link', { hasText: 'Morning brief' }).first()).toHaveText('Morning brief') // Details also lists the built-in Daily brief routine, and Bot settings (#1230) may repeat the row
    const more = pane.getByRole('button', { name: 'More for Morning brief' }).first()
    const box = await more.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(32)
    expect(box!.height).toBeGreaterThanOrEqual(32)
  })

  const rem = await call('POST', '/api/routines', { agentId: bot.id, name: 'Stretch', reminder: 'Stand up and stretch.', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload(); await page.locator('.rail').waitFor() // the app reads routines at load: a routine made through the API shows after a reload (r6 does the same)
  if (!(await page.getByRole('region', { name: 'Details' }).isVisible().catch(() => false))) { await openBot(page, 'Routine Bot'); await openDetails(page) } // the Details pane and the open Bot survive a reload; at the small width the pane covers the composer

  await test.step('#1 Run now shows Running, then a toast with Open that lands on the message', async () => {
    await pane.getByRole('button', { name: 'More for Stretch' }).first().click()
    await page.getByRole('menuitem', { name: 'Run now' }).click()
    const toast = page.locator('[data-sileo-toast]').filter({ hasText: 'Stretch ran' })
    await expect(toast).toBeVisible({ timeout: 15_000 })
    await toast.locator('[data-sileo-button]', { hasText: 'Open' }).click()
    await expect(page.getByText('Stand up and stretch.').first()).toBeAttached() // at the small width the Details pane covers the chat
    const runs = await call('GET', `/api/routines/${rem.id}/runs`)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ status: 'ok', summary: 'Reminder sent' })
    expect(runs[0].entryId).toBeTruthy()
  })

  await test.step('#1 clicking the title opens the routine view, not the Edit Bot modal', async () => {
    await pane.getByRole('button', { name: 'Stretch', exact: true }).first().click()
    const dlg = page.getByRole('dialog', { name: 'Stretch' })
    await expect(dlg).toBeVisible()
    await expect(dlg.getByText('Last runs')).toBeVisible()
    await expect(dlg.getByText(/Done · .* · Reminder sent/)).toBeVisible()
    for (const n of ['Run now', 'Pause', 'Edit', 'Delete']) await expect(dlg.getByRole('button', { name: n, exact: true })).toBeVisible()
    await expect(page.getByText('Edit Bot')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.ui-scrim')).toHaveCount(0)
  })
})

test('waiting: a toast with Open and a rail list when a Bot you are not looking at needs you', async ({ page, env }) => {
  const call = api(env)
  const a = await call('POST', '/api/agents', { name: 'Needy Bot' })
  await call('PATCH', `/api/agents/${a.id}`, { plugins: ['computer'] })
  const b = await call('POST', '/api/agents', { name: 'Calm Bot' })
  await openBot(page, 'Calm Bot')
  await call('POST', '/api/sendPrompt', { agentId: a.id, messageId: crypto.randomUUID(), text: 'rwr3 need' })

  const toast = page.locator('[data-sileo-toast]').filter({ hasText: 'Needy Bot needs you' })
  await expect(toast).toBeVisible({ timeout: 20_000 })

  await test.step('the rail bell lists each ask with Bot, what, age and Open', async () => {
    const bell = page.locator('.rail').getByRole('button', { name: /Waiting for you, 1/ })
    await bell.click()
    const list = page.getByRole('dialog', { name: 'Waiting for you' })
    await expect(list.getByText('Needy Bot')).toBeVisible()
    await expect(list.getByText(/ago|now|just/i).first()).toBeVisible()
    await list.getByRole('button', { name: 'Open Needy Bot' }).click()
    await expect(page.locator('.approval.pending')).toHaveCount(1)
    expect(b.id).not.toBe(a.id)
  })

  await test.step('Details of a waiting Bot never says "Nothing running"', async () => {
    const pane = await openDetails(page)
    await expect(pane.getByText('Nothing running')).toHaveCount(0)
  })
})
