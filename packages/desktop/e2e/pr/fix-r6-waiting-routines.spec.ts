import { deleteBotsItCreates, expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

deleteBotsItCreates()

// Friction r6: waiting toast and popover (#1, #9), routine Undo (#2), Add routine and suggestions (#4), Run now (#5), Cmd+Shift+N (#6), morning card (#7).
const SCRIPT = {
  'r6 need a': { match: 'r6 need a', tool: 'box_write_file', input: { path: 'r6-a.txt', content: 'a' } },
  'r6 need b': { match: 'r6 need b', tool: 'box_write_file', input: { path: 'r6-b.txt', content: 'b' } },
  'r6 sugg': { match: 'r6 sugg', tool: 'suggest', input: { kind: 'routine', name: 'Weekday digest', prompt: 'Summarise my unread email.', cron: '30 8 * * 1-5', reason: 'You keep asking for this.' } },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...SCRIPT }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
}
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
const focusIn = (page: Page, sel: string) => page.evaluate((s) => !!document.activeElement?.closest(s), sel)

test('the morning check no longer posts a checklist card: the Bot says it in words', async ({ page, env }) => {
  test.slow()
  // Setup-type findings wait on a fresh install until someone has written to a Bot (health forOwner): write to one before the daily check, 15 s after the server starts.
  await api(env)('POST', '/api/sendPrompt', { agentId: env.throwaway, messageId: crypto.randomUUID(), text: 'hello' })
  await page.waitForTimeout(25_000) // the daily check runs 15 s after the server starts
  await expect(page.locator(`${SHOWN_CHAT} .wg-items`)).toHaveCount(0) // findings have no buttons: no card, the Bot is woken with them
  await expect(page.getByText('Mac daemon')).toHaveCount(0)
})

test('waiting: no toast, the list is wide, and answering keeps it open with focus on the next row', async ({ page, env }) => {
  const call = api(env)
  const mk = async (name: string) => { const a = await call('POST', '/api/agents', { name }); await call('PATCH', `/api/agents/${a.id}`, { plugins: ['computer'] }); return a }
  const a = await mk('R6 Asker A'), b = await mk('R6 Asker B')
  await mk('R6 Viewer')
  await openBot(page, 'R6 Viewer')
  await call('POST', '/api/sendPrompt', { agentId: a.id, messageId: crypto.randomUUID(), text: 'r6 need a' })
  await expect(page.locator('.rail').getByRole('button', { name: /Waiting for you, 1/ })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-sileo-toast]')).toHaveCount(0) // #1: the bell and the system notification are the cue, never an in-app toast
  expect((await call('GET', '/api/approvals')).length).toBeGreaterThan(0)
  await call('POST', '/api/sendPrompt', { agentId: b.id, messageId: crypto.randomUUID(), text: 'r6 need b' })
  await expect(page.locator('.rail').getByRole('button', { name: /Waiting for you, 2/ })).toBeVisible({ timeout: 20_000 })

  await page.locator('.rail').getByRole('button', { name: /Waiting for you/ }).click()
  const list = page.getByRole('dialog', { name: 'Waiting for you' })
  await expect(list).toBeVisible()
  expect((await list.boundingBox())!.width).toBeGreaterThanOrEqual(420) // #9: fits the row without wrapping the file name
  await list.getByRole('button', { name: /^Approve for R6 Asker A/ }).click()
  await expect(list.locator('.waiting-row')).toHaveCount(1)
  await expect(list).toBeVisible() // stays open
  expect(await focusIn(page, '.waiting-panel')).toBe(true) // focus moved to the next row, not <body>
  await list.getByRole('button', { name: /^Not now for R6 Asker B/ }).click()
  await expect(page.locator('.rail').getByRole('button', { name: /Waiting for you/ })).toBeFocused() // list empty: focus is the bell
})

test('routines: Undo survives a click on the toast body; Add routine stays on Details; Run now shows Running at once', async ({ page, env }) => {
  const call = api(env)
  const bot = await call('POST', '/api/agents', { name: 'R6 Routine Bot' })
  await call('POST', '/api/routines', { agentId: bot.id, name: 'R6 Keep', prompt: 'x', trigger: { kind: 'cron', cron: '0 10 * * 1-5' } })
  await call('POST', '/api/routines', { agentId: bot.id, name: 'R6 Brief', prompt: 'Summarize', trigger: { kind: 'cron', cron: '0 9 * * 1-5' } })
  await page.reload(); await page.locator('.rail').waitFor() // the app reads routines at load
  await openBot(page, 'R6 Routine Bot')
  const pane = await openDetails(page)
  await expect(pane.getByRole('button', { name: 'More for R6 Keep' })).toBeVisible()

  await test.step('#4 Add routine is at the top of the list although routines exist', async () => {
    await expect(pane.getByRole('button', { name: 'Add routine' })).toBeVisible()
    await pane.getByRole('button', { name: 'Add routine' }).click()
    await expect(page.getByRole('dialog', { name: 'Add routine' })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('#5 Run now: Running… and a disabled button right away', async () => {
    await openDetails(page) // at the small width Escape in the dialog also closes the pane
    await pane.getByRole('button', { name: 'More for R6 Keep' }).click()
    await page.getByRole('menuitem', { name: 'Run now' }).click()
    await expect(pane.getByRole('status').filter({ hasText: 'Running…' })).toBeVisible({ timeout: 1000 })
    await expect(pane.getByRole('button', { name: 'More for R6 Keep' })).toBeDisabled()
    await expect(pane.getByRole('status').filter({ hasText: 'Running…' })).toHaveCount(0, { timeout: 30_000 })
  })

  await test.step('#2 a click on the toast body (not the pill) no longer eats the Undo; the pill restores the routine', async () => {
    await openDetails(page)
    await pane.locator('.routine-link', { hasText: 'R6 Brief' }).click()
    await page.getByRole('dialog', { name: 'R6 Brief' }).getByRole('button', { name: 'Delete', exact: true }).click()
    const toast = page.locator('[data-sileo-toast]').filter({ hasText: 'Deleted R6 Brief' })
    await expect(toast).toBeVisible()
    expect((await call('GET', '/api/routines')).map((r: any) => r.name)).not.toContain('R6 Brief')
    const box = (await toast.boundingBox())!
    await page.mouse.click(box.x + 40, box.y + box.height - 16) // the body, where the report's click landed
    await page.waitForTimeout(600)
    await expect(toast.locator('[data-sileo-button]')).toBeVisible()
    await toast.locator('[data-sileo-button]', { hasText: 'Undo' }).click()
    await expect.poll(async () => (await call('GET', '/api/routines')).map((r: any) => r.name), { timeout: 10_000 }).toContain('R6 Brief')
  })
})

test('a routine suggestion offers Make it a routine, prefilled', async ({ page, env }) => {
  const call = api(env)
  const name = `R6 Suggester ${[...String(Date.now() % 100000)].map((d) => 'abcdefghij'[+d]).join('')}` // one fresh Bot per project: a repeat suggestion on the same Bot is refused
  const bot = await call('POST', '/api/agents', { name })
  await page.reload(); await page.locator('.rail').waitFor() // the palette only knows Bots the app loaded: without this it can open another Bot
  await openBot(page, name)
  await call('POST', '/api/sendPrompt', { agentId: bot.id, messageId: crypto.randomUUID(), text: 'r6 sugg' })
  const card = page.getByRole('group', { name: /New routine: Weekday digest/ })
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Make it a routine' }).click()
  const dlg = page.getByRole('dialog', { name: 'Add routine' })
  await expect(dlg.getByLabel('Name')).toHaveValue('Weekday digest')
  await expect(dlg.getByLabel('What should the Bot do?')).toHaveValue('Summarise my unread email.')
  await expect(dlg.getByLabel('Time')).toHaveValue('08:30')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg).toHaveCount(0)
  expect((await call('GET', '/api/routines')).map((r: any) => r.name)).toContain('Weekday digest')
  await expect(card.getByText('Dismissed')).toBeVisible() // settled, so Accept cannot add a duplicate
})

test('Cmd+Shift+N opens a new note in Edit mode with the caret in the body, not in the chat box', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/agents', { name: 'R6 Note Bot' })
  await page.reload(); await page.locator('.rail').waitFor() // the palette only knows Bots the app loaded
  await openBot(page, 'R6 Note Bot')
  const box = page.locator('textarea[aria-label="Message"]')
  await box.fill('half typed'); await box.focus()
  await page.keyboard.press('ControlOrMeta+Shift+n')
  await expect.poll(() => focusIn(page, '.cm-editor, [contenteditable="true"]'), { timeout: 15_000 }).toBe(true)
  await page.keyboard.type('note body')
  await expect(page.locator('.cm-content, [contenteditable="true"]').filter({ hasText: 'note body' }).first()).toBeVisible()
  await expect(box).toHaveValue('half typed') // the draft is untouched
  await expect(page.locator('.vh-status.unsaved')).toHaveCount(0, { timeout: 15_000 }) // let the note autosave: a dirty editor makes the next test's page.reload() wait on a beforeunload prompt
})
