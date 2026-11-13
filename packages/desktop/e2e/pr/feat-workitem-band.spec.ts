import { expect, test, deleteBotsItCreates } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// WORKITEM_SHOTS=<dir> also saves screenshots (dark + light, 1440 + 760).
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
  await page.keyboard.press('Enter')
  await expect(page.locator('.chat-id, .chat-bar').getByText(name).first()).toBeVisible()
}
async function send(page: Page, text: string) {
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
/** Approve a file tool's card if the Bot's approval mode raised one. */
async function approveIfAsked(page: Page) {
  const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
  await b.click({ timeout: 4000 }).catch(() => {})
}

test('work item band: goal edits and persists, a Bot file edit is a New chip, review, revert, undo revert, open, collapse', async ({ page, env }) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Band Bot' })
  const orig = '# Plan\n\none\n'
  const file = await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'plan.md', text: orig })
  await openBot(page, 'Band Bot')
  const band = page.getByRole('region', { name: 'Thread work item' })
  await send(page, 'wi edit')
  await approveIfAsked(page)
  await expect(band).toBeVisible({ timeout: 20_000 })

  // goal: defaults to the thread title; Enter saves; the server keeps it
  await expect(band.getByRole('button', { name: /Thread goal: wi edit/ })).toBeVisible()
  await band.getByRole('button', { name: /Thread goal/ }).click()
  const goal = band.getByRole('textbox', { name: 'Thread goal' })
  await goal.fill('Fix the plan')
  await goal.press('Enter')
  await expect(band.getByRole('button', { name: 'Thread goal: Fix the plan. Edit' })).toBeVisible()
  await expect.poll(async () => ((await call(env, 'GET', `/api/agents/${bot.id}/threads`)) as { goal: string }[]).map((t) => t.goal)).toContain('Fix the plan')

  // status settles to Ready; cost line shows the model, details open on click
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

  // the file opened as a workbench tab: step back to the thread (its band lives in the chat)
  await page.keyboard.press('ControlOrMeta+Shift+BracketLeft')
  await expect(band).toBeVisible()

  // collapse is remembered for this thread
  await band.getByRole('button', { name: 'Collapse work item' }).click()
  await expect(band.locator('.wi-outs')).toHaveCount(0)
  await page.reload(); await page.locator('.rail').waitFor()
  await openBot(page, 'Band Bot')
  await expect(page.getByRole('region', { name: 'Thread work item' })).toHaveClass(/collapsed/)
  await page.getByRole('button', { name: 'Expand work item' }).click()
  await expect(page.locator('.wi-outs')).toBeVisible()

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    const base = { ...(await call(env, 'GET', '/api/settings')) }
    for (const theme of ['dark', 'light'] as const) {
      await call(env, 'PUT', '/api/settings', { ...base, theme })
      for (const w of [1440, 760]) {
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
