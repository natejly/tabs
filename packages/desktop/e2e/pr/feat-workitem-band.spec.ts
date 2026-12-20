import { expect, test, deleteBotsItCreates, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { openStagePanel, showChat } from '../stage'

// WORKITEM_SHOTS=<dir> also saves screenshots of the ⌘I pane (dark + light, 1600 + 900).
const SHOTS = process.env.WORKITEM_SHOTS
const ENTRIES = {
  'wi-edit': { match: 'wi edit', tool: 'file_edit', input: { path: 'plan.md', baseVersion: 1, ops: [{ op: 'replace_all', text: '# Plan\n\ntwo\n' }] } },
  'wi-create': { match: 'wi create', tool: 'file_create', input: { path: 'notes/brief.md', text: '# Brief\n\nhello\n' } },
}
let before = ''
deleteBotsItCreates()
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
  return r.json() as Promise<any>
}
async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await expect(page.locator('.palette').getByText(name, { exact: true }).first()).toBeVisible() // the new Bot may reach the app a beat after the API call
  await page.locator('.palette').getByText(name, { exact: true }).first().click() // by row, not Enter: the first row is not always the new Bot
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 15_000 }) // the Bot's chat is open (the pane identity label may be a thread title)
}
async function send(page: Page, text: string) {
  await showChat(page)
  await page.getByText('You were just created').first().waitFor({ timeout: 4000 }).catch(() => {}) // a new Bot's setup run swallows a message typed during it
  await expect(page.locator(`${SHOWN_CHAT} .composer`).getByRole('button', { name: /stop/i })).toHaveCount(0, { timeout: 20_000 })
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
/** Approve a file tool's card if the Bot's approval mode raised one. */
async function approveIfAsked(page: Page) {
  const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
  await b.click({ timeout: 12_000 }).catch(() => {})
}

test('This thread (details pane): a Bot file edit is a New chip, review, revert, undo revert, open', async ({ page, env, size }) => {
  test.skip(size.width < 1000, 'asserts the chat and the details panel together; at 900px they take turns (covered by the Stage spec)')
  const bot = await call(env, 'POST', '/api/agents', { name: 'Band Bot' })
  const orig = '# Plan\n\none\n'
  const file = await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'plan.md', text: orig })
  await openBot(page, 'Band Bot')
  await openStagePanel(page, 'Details') // the thread's work item lives at the top of the details pane
  const band = page.getByRole('region', { name: 'This thread' })
  await expect(shownChat(page).root.getByRole('region', { name: /work item/i })).toHaveCount(0) // nothing above the transcript any more
  await send(page, 'wi edit')
  await approveIfAsked(page)
  await openStagePanel(page, 'Details') // 900px: the chat and the Stage take turns
  await expect(band).toBeVisible({ timeout: 20_000 })

  // no goal field; status settles to Ready; cost line shows the model, details open on click
  await expect(band.getByText('Goal', { exact: true })).toHaveCount(0)
  await expect(band.getByRole('status')).toHaveText(/Ready/, { timeout: 20_000 })
  await band.getByRole('button', { name: /Claude|claude|Sonnet|Haiku/ }).first().click()
  const pop = page.getByRole('dialog', { name: 'Thread usage' })
  await expect(pop).toContainText('Tool calls')
  await expect(pop).toContainText('Model calls')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)

  // the Bot's edit is a New chip
  const chip = band.locator('.wi-chip', { hasText: 'plan.md' })
  await expect(chip).toBeVisible({ timeout: 15_000 })
  await expect(chip).toHaveAttribute('data-state', 'new')
  await expect(band.getByRole('button', { name: 'Review all' })).toBeEnabled()

  // mark reviewed
  await chip.hover()
  await chip.getByRole('button', { name: 'Mark plan.md reviewed' }).click()
  await expect(chip).toHaveAttribute('data-state', 'reviewed')
  await expect(band.getByRole('button', { name: 'All reviewed' })).toBeDisabled()
  expect((await call(env, 'GET', `/api/files/${file.id}/reviewed`)).version).toBe(2)

  // revert puts back the text from before the Bot touched it, and can be undone
  await chip.hover()
  await chip.getByRole('button', { name: 'Revert plan.md' }).click()
  await expect(chip).toHaveAttribute('data-state', 'reverted')
  expect((await call(env, 'GET', `/api/files/${file.id}`)).text).toBe(orig)
  await chip.hover()
  await chip.getByRole('button', { name: 'Undo revert plan.md' }).click()
  await expect(chip).not.toHaveAttribute('data-state', 'reverted')
  expect((await call(env, 'GET', `/api/files/${file.id}`)).text).toBe('# Plan\n\ntwo\n')

  // a file the Bot created has no earlier version: no revert offered
  await send(page, 'wi create')
  await approveIfAsked(page)
  const made = band.locator('.wi-chip', { hasText: 'brief.md' })
  await expect(made).toBeVisible({ timeout: 20_000 })
  await expect(made).toHaveAttribute('data-state', 'new')
  await made.hover()
  await expect(made.getByRole('button', { name: /Revert brief.md/ })).toHaveCount(0)

  // Review all opens the first New one in the file view beside the chat
  await band.getByRole('button', { name: 'Review all' }).click()
  await expect(page.locator('.viewer, .viewer-doc, .doc-surface').first()).toBeVisible()
  await expect(page.getByText('hello').first()).toBeVisible()

  // the file opened as a Stage item: step back to the thread, the section is still in the pane
  await openStagePanel(page, 'Details') // the file is another item on the Stage: step back to the Details item
  await expect(band).toBeVisible()

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    const base = { ...(await call(env, 'GET', '/api/settings')) }
    for (const theme of ['dark', 'light'] as const) {
      await call(env, 'PUT', '/api/settings', { ...base, theme })
      for (const w of [1600, 900]) {
        await env.app.evaluate(({ BrowserWindow }, [cw]) => { const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; win.setContentSize(cw!, 900) }, [w])
        await page.waitForTimeout(700)
        await page.mouse.move(5, 5)
        await page.screenshot({ path: `${SHOTS}/band-${theme}-${w}.png` })
        await page.locator('.wi-chip', { hasText: 'plan.md' }).hover()
        await page.screenshot({ path: `${SHOTS}/band-${theme}-${w}-hover.png` })
        await page.getByRole('button', { name: /Claude|claude|Sonnet|Haiku/ }).first().click()
        await page.waitForTimeout(200)
        await page.screenshot({ path: `${SHOTS}/band-${theme}-${w}-popover.png` })
        await page.keyboard.press('Escape')
      }
    }
    await call(env, 'PUT', '/api/settings', base)
  }
})
