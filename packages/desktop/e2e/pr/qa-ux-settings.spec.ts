import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, openBotChat, SHOWN_CHAT } from '../fixtures'

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)

// Keyboard users used to land on the page body after ⌘, and Esc did nothing.
test('Settings: opening focuses the current page, Esc leaves, Esc in a field does not', async ({ page }) => {
  await openBotChat(page, 'Bot 01')
  await page.keyboard.press('ControlOrMeta+,')
  const nav = page.locator('.set-nav [role="tab"][aria-selected="true"]')
  await expect(nav).toBeFocused()
  const search = page.locator('.settings input').first()
  await search.focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings')).toBeVisible() // the field keeps its Esc
  await nav.focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
})

// The notice said "no key for t..." and offered nothing.
test('Auto check unavailable note sits in the approval card and fits', async ({ page, env }) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ qus: { match: 'qus write', tool: 'box_write_file', input: { path: 'qus.txt', content: 'hello' } }, ...JSON.parse(before) }))
  const s = await call(env, 'GET', '/api/settings')
  await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  try {
    await openBotChat(page, 'Bot 09')
    await page.getByRole('button', { name: /^Mode:/ }).click()
    await page.getByText('Auto (review, then act)').click()
    const ta = page.getByRole('textbox', { name: 'Message' })
    await ta.fill('qus write'); await ta.press('Enter')
    // The note lives inside the approval card (#1177, d2762ae22); the separate notice card and its Models-settings button are gone.
    const note = page.locator(`${SHOWN_CHAT} .approval.pending .approval-hint`, { hasText: "Auto check couldn't run" })
    await expect(note).toBeVisible({ timeout: 20_000 })
    await expect(note).not.toContainText('...')
    expect(await note.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true) // fits, no clipping
  } finally {
    writeFileSync(env.fakeScript, before)
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', s)
  }
})
