import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, openBotChat, SHOWN_CHAT } from '../fixtures'

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)

// The card advertises ⌘↵, but focus stays in the composer when it arrives and the key only worked inside the card.
test('⌘↵ approves the waiting card from an empty composer', async ({ page, env }) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ qux: { match: 'qux write', tool: 'box_write_file', input: { path: 'qux.txt', content: 'hello' } }, ...JSON.parse(before) }))
  const s = await call(env, 'GET', '/api/settings')
  await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  try {
    await openBotChat(page, 'Bot 07')
    const ta = page.getByRole('textbox', { name: 'Message' })
    await ta.fill('qux write'); await ta.press('Enter')
    const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
    await expect(card).toBeVisible({ timeout: 20_000 })
    await ta.fill('half a thought')
    await page.keyboard.press('ControlOrMeta+Enter') // a draft in the box keeps ⌘↵ for sending
    await expect(card).toBeVisible()
    await ta.fill('')
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(card).toHaveCount(0, { timeout: 10_000 })
  } finally {
    writeFileSync(env.fakeScript, before)
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', s)
  }
})

// The Skip confirm opens from a menu row that is gone by then; Esc left focus on the page body.
test('cancelling the Skip permissions confirm puts focus back in the composer', async ({ page }) => {
  await openBotChat(page, 'Bot 10')
  await page.getByRole('button', { name: /^Mode:/ }).click()
  await page.getByText('Skip permissions', { exact: true }).first().click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused()
})
