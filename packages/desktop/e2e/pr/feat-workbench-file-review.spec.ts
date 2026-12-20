import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// File review: a Bot-edited file opens on the diff; Keep / Revert; edit + Cmd+S; a concurrent Bot write gives the merge view; Ask-to-change sends the line range.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/file-review'
mkdirSync(SHOTS, { recursive: true })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const script = (env: Env, entries: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...entries, ...JSON.parse(before) }, null, 2))
const say = async (page: Page, text: string) => {
  await page.getByText('You were just created').first().waitFor({ timeout: 4000 }).catch(() => {}) // a new Bot starts its setup run; a message typed during it is lost
  await expect(page.locator(`${SHOWN_CHAT} .composer`).getByRole('button', { name: /stop/i })).toHaveCount(0, { timeout: 20_000 })
  const box = shownChat(page).box; await box.fill(text); await box.press('Enter') }
const approveIfAsked = async (page: Page) => {
  const ok = page.getByRole('button', { name: /^Approve/ }).first()
  if (await ok.waitFor({ timeout: 3000 }).then(() => true, () => false)) await ok.click()
}
const SRC = Array.from({ length: 14 }, (_, i) => `export const line${i + 1} = ${i + 1} // keep this`).join('\n') + '\n'
const edit = (path: string, baseVersion: number, old: string, next: string) => ({ tool: 'file_edit', input: { path, baseVersion, ops: [{ op: 'str_replace', old, new: next }] } })

test('review: diff on open, Keep, Revert, edit + Cmd+S, concurrent Bot write -> merge view, ask to change', async ({ page, env, boot }, testInfo) => {
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-${n}.png` })
  const bot = await call(env, 'POST', '/api/agents', { name: 'Reviewer Bot' })
  const file = await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'review.ts', text: SRC })
  script(env, {
    'fr-1': { match: 'fr edit one', ...edit('review.ts', 1, 'line3 = 3', 'line3 = 33') },
    'fr-2': { match: 'fr edit two', ...edit('review.ts', 2, 'line5 = 5', 'line5 = 55') },
    'fr-3': { match: 'fr edit three', ...edit('review.ts', 4, 'line9 = 9', 'line9 = 99') },
  })
  await boot()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  // The Bot is driven through the API: the file view is a tab in the one pane (#828), so the chat composer is not on screen while it is open.
  const botSays = async (p: string, wait: number) => {
    await page.getByText('You were just created').first().waitFor({ timeout: 4000 }).catch(() => {})
    await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === bot.id).status, { timeout: 20_000 }).toBe('idle')
    await call(env, 'POST', '/api/sendPrompt', { agentId: bot.id, messageId: crypto.randomUUID(), text: p })
    await expect.poll(async () => {
      for (const ap of await call(env, 'GET', '/api/approvals')) await call(env, 'POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      return (await call(env, 'GET', `/api/files/${file.id}`)).version
    }, { timeout: 30_000 }).toBe(wait)
  }
  const reviewed = async () => (await call(env, 'GET', `/api/files/${file.id}/reviewed`)).version

  // 1. A Bot edit opens on the diff
  await botSays('fr edit one', 2)
  await page.locator(`${SHOWN_CHAT} .transcript .doc-card:not(.gone)`, { hasText: 'review.ts' }).last().click()
  const changes = page.locator('.fr-changes')
  await expect(changes).toBeVisible()
  await expect(changes.locator('.fr-row.del')).toContainText('line3 = 3')
  await expect(changes.locator('.fr-row.add')).toContainText('line3 = 33')
  await shot('1-changes')

  // 2. Keep marks it reviewed and shows the file
  await changes.getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(changes).toHaveCount(0)
  await expect(page.locator('.fr-code')).toContainText('line3 = 33')
  expect(await reviewed()).toBe(2)
  await shot('2-file')

  // 3. Another Bot edit, Revert restores the version before it
  await botSays('fr edit two', 3)
  await expect(changes).toBeVisible()
  await expect(changes.locator('.fr-row.add')).toContainText('line5 = 55')
  await changes.getByRole('button', { name: 'Revert', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revert' }).click()
  await expect.poll(async () => (await call(env, 'GET', `/api/files/${file.id}`)).text).toContain('line5 = 5 //')
  expect((await call(env, 'GET', `/api/files/${file.id}`)).version).toBe(4)
  await expect(changes).toHaveCount(0)

  // 4. Edit and Cmd+S
  await page.getByRole('radio', { name: 'Edit' }).click()
  const ta = page.locator('textarea.fr-ta')
  await expect(ta).toBeVisible()
  await ta.click()
  await ta.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
  await page.keyboard.type('// by the owner\n')
  await expect(page.locator('.unsaved')).toBeVisible()
  await shot('3-editing-unsaved')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(async () => (await call(env, 'GET', `/api/files/${file.id}`)).version).toBe(5)
  expect((await call(env, 'GET', `/api/files/${file.id}`)).text.startsWith('// by the owner\n')).toBe(true)
  await expect(page.locator('.unsaved')).toHaveCount(0)

  // 5. Typing, then the Bot writes: the merge view, and Save is refused until resolved
  await page.keyboard.type('// second thought\n')
  await expect(page.locator('.unsaved')).toBeVisible()
  await botSays('fr edit three', 6)
  const merge = page.locator('.editor-conflict')
  await expect(merge).toBeVisible()
  await expect(merge).toContainText('Bot changed this file while you were editing')
  await expect(merge.locator('.fr-row.del, .fr-row.add').first()).toBeVisible()
  await shot('4-conflict')
  await merge.getByRole('button', { name: 'Keep mine' }).click()
  await expect(merge).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(async () => (await call(env, 'GET', `/api/files/${file.id}`)).version).toBe(7)
  const text = (await call(env, 'GET', `/api/files/${file.id}`)).text as string
  expect(text).toContain('// second thought')
  expect(text).toContain('line9 = 9 //') // Keep mine puts the owner's text on top of the Bot's...
  expect((await call(env, 'GET', `/api/files/${file.id}/versions/6`)).text).toContain('line9 = 99') // ...which stays in the history

  // 6. Ask to change: select lines in the read view, send, and the request carries the range
  await page.getByRole('radio', { name: 'View' }).click()
  await page.locator('.fr-src code').waitFor()
  await page.evaluate(() => {
    const code = document.querySelector('.fr-src code')!
    const w = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n as Text)
    const r = document.createRange()
    const all = nodes.map((n) => n.data).join('')
    const at = (idx: number) => { let acc = 0; for (const n of nodes) { if (idx <= acc + n.length) return [n, idx - acc] as const; acc += n.length } return [nodes.at(-1)!, nodes.at(-1)!.length] as const }
    const lines = all.split('\n')
    const start = lines.slice(0, 3).join('\n').length + 1, end = lines.slice(0, 5).join('\n').length
    r.setStart(...at(start)); r.setEnd(...at(end))
    const s = getSelection()!; s.removeAllRanges(); s.addRange(r)
  })
  const chip = page.locator('.fr-ask .sel-ask')
  await expect(chip).toContainText('lines 4-5')
  await shot('5-ask-chip')
  await chip.click()
  await page.locator('.fr-ask input').fill('make these constants strings')
  await shot('6-ask-prompt')
  const req = page.waitForRequest((r) => r.url().endsWith('/api/sendPrompt'))
  await page.locator('.fr-ask input').press('Enter')
  const body = JSON.parse((await req).postData()!)
  expect(body.agentId).toBe(bot.id)
  expect(body.viewing).toMatchObject({ kind: 'file', id: file.id, version: 7, lines: { from: 4, to: 5 } })
  expect(body.text).toContain('make these constants strings')
  await expect(page.locator('.fr-ask')).toContainText('Sent to Reviewer Bot')
  await shot('7-ask-sent')
})
