import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'

// An answered or acknowledged card leaves the chat (no leftover line), stays gone after a reload, and a card still waiting stays.
// HIDE_SHOTS=<dir> drops screenshots; PHASE=before names the shots of the old build, where the post-answer assertions are expected to fail.
const SHOTS = process.env.HIDE_SHOTS
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}-${process.env.PHASE ?? 'after'}.png`) })
}
type Env = { url: string; token: string; fakeScript: string }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
}
const quiz = (page: Page, title: string) => page.locator(`${SHOWN_CHAT} .transcript .wg-card`).filter({ hasText: title })

test('answered question and approval cards leave the chat, also after a reload; a pending card stays', async ({ page, env }) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    hq1: { match: 'hide quiz one', tool: 'ask_owner', input: { title: 'Which tools first?', multi: true, options: [{ id: 'g', label: 'Gmail' }, { id: 'c', label: 'Calendar' }] } },
    hq2: { match: 'hide quiz two', tool: 'ask_owner', input: { title: 'Which venue later?', multi: true, options: [{ id: 'a', label: 'Barn' }, { id: 'b', label: 'Garden' }] } },
    hw: { match: 'hide write', tool: 'box_write_file', input: { path: 'hide.txt', content: 'hello' } },
    ...JSON.parse(before),
  }, null, 2))
  const s = await call(env, 'GET', '/api/settings')
  const saved = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }
  try {
    await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    await openBot(page, 'Throwaway')

    // Question card: answer it, it collapses away.
    await send(page, 'hide quiz one')
    await expect(quiz(page, 'Which tools first?').last()).toBeVisible({ timeout: 20_000 })
    await shot(page, '1-question-pending')
    await quiz(page, 'Which tools first?').getByRole('checkbox', { name: 'Gmail' }).check()
    await quiz(page, 'Which tools first?').getByRole('button', { name: 'Send', exact: true }).click()
    await page.waitForTimeout(900)
    await shot(page, '2-question-answered')
    await expect(quiz(page, 'Which tools first?')).toHaveCount(0)

    // Approval card: approve it, it goes too.
    await send(page, 'hide write')
    const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
    await expect(card).toBeVisible({ timeout: 20_000 })
    await shot(page, '3-approval-pending')
    await card.getByRole('button', { name: /^Approve/ }).click()
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toHaveCount(0)
    await page.waitForTimeout(900)
    await expect(page.locator(`${SHOWN_CHAT} .approval`)).toHaveCount(0)

    // A second question stays while it waits.
    await send(page, 'hide quiz two')
    await expect(quiz(page, 'Which venue later?').last()).toBeVisible({ timeout: 20_000 })
    await shot(page, '4-pending-stays')

    // Reload: the answered ones stay hidden, the waiting one stays shown.
    await page.reload()
    await expect(composer(page)).toBeVisible({ timeout: 20_000 }) // the app reopens the same Bot
    await expect(quiz(page, 'Which venue later?').last()).toBeVisible({ timeout: 20_000 })
    await expect(quiz(page, 'Which tools first?')).toHaveCount(0)
    await expect(page.locator(`${SHOWN_CHAT} .approval`)).toHaveCount(0)
    await shot(page, '5-after-reload')
  } finally {
    writeFileSync(env.fakeScript, before)
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...saved }).catch(() => {})
  }
})
