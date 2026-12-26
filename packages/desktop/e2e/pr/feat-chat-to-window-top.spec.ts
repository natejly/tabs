import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab, openSessions, setLayout } from '../stage'

// The chat runs to the window's top edge, under the Bot pill; the Stage keeps its tabs above it. The New tab's shortcuts are one row.
const top = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().top))

test('chat text scrolls to the window top, with and without the Stage', async ({ page, env }, info) => {
  await page.locator('.rail .rail-bot').nth(1).click()
  const id = await page.locator('.rail .rail-bot').nth(1).getAttribute('data-id')
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  for (let i = 0; i < 12; i++) await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: id, messageId: crypto.randomUUID(), text: `Top edge message ${i + 1}: a line long enough to wrap across the chat column so that there is plenty to scroll through here. ${'more words '.repeat(30)}` }) })
  await expect(page.getByText('Top edge message 12', { exact: false }).first()).toBeVisible({ timeout: 60_000 })
  await setLayout(page, 'hidden')
  const chat = page.locator('.cs-chat .transcript:visible')
  await expect.poll(() => top(page, '.cs-chat .transcript:visible')).toBeLessThanOrEqual(1)
  // at rest at the very start, nothing sits under the row or in the fade
  await chat.evaluate((e) => { e.scrollTop = 0 })
  expect(await chat.evaluate((e) => parseFloat(getComputedStyle(e).paddingTop))).toBeGreaterThanOrEqual(56)
  await chat.evaluate((e) => { e.scrollTop = e.scrollHeight / 2 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: info.outputPath('chat-hidden.png') })
  // the pill is still what a click at its place hits
  expect(await page.locator('.top-rail .chat-id').evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)

  await openNewTab(page)
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  await page.waitForTimeout(500)
  await page.screenshot({ path: info.outputPath('chat-split.png') })
  if (!(await page.locator('.chat-stage').getAttribute('data-narrow'))) {
    expect(await top(page, '.cs-chat .transcript:visible')).toBeLessThanOrEqual(1)
    expect(await top(page, '.stage')).toBeGreaterThanOrEqual(39) // below its tabs
  }
})

test('New tab shortcuts stay on one row, narrow or wide', async ({ page }, info) => {
  await page.evaluate(() => localStorage.setItem('boathouse.ntp', JSON.stringify({ mine: Array.from({ length: 8 }, (_, i) => ({ title: `Site ${i + 1}`, url: `https://s${i + 1}.test/` })), hidden: [], off: [] })))
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').nth(1).click()
    await openNewTab(page)
    const tiles = page.locator('.ntp-sec[data-id="shortcuts"] .ntp-tilewrap:visible')
    await expect(tiles).toHaveCount(5)
    const tops = () => tiles.evaluateAll((l) => new Set(l.map((e) => Math.round(e.getBoundingClientRect().top))).size)
    expect(await tops()).toBe(1)
    await page.screenshot({ path: info.outputPath('newtab.png') })
    await page.locator('.ntp-tiles').first().evaluate((e) => { (e as HTMLElement).style.width = '320px' })
    expect(await tops()).toBe(1)
  } finally { await page.evaluate(() => localStorage.removeItem('boathouse.ntp')) }
})

test('New tab lists coding sessions: needs you, then finished, then running, then the rest', async ({ page }, info) => {
  const now = Date.now(), base = { agentId: '', repoId: 'r', prompt: 'p', createdAt: now - 9e6, engine: 'claude-code', turns: 1, files: [] }
  const id = (await page.locator('.rail .rail-bot').first().getAttribute('data-id'))!
  const s = (n: string, o: object) => ({ ...base, agentId: id, id: n, title: n, state: 'ready', live: false, startedAt: now - 6e5, ...o })
  await page.route(/\/sessions(\?.*)?$/, (r) => r.fulfill({ json: [s('older', { startedAt: now - 8e6 }), s('newer', {}), s('running', { state: 'running', live: true }), s('finished', { unreadAt: now - 1e5, endedAt: now - 1e5 }), s('asks', { state: 'waiting', live: true, waiting: { kind: 'approval', approvalId: 'a', toolName: 'Bash', summary: 'x' } }), s('put-away', { settledAt: now })] }))
  await page.locator('.rail .rail-bot').first().click()
  await openNewTab(page)
  const rows = page.locator('.ntp-sec[data-id="coding"] .ntp-row:visible')
  await expect(rows).toHaveCount(5, { timeout: 15_000 })
  await page.screenshot({ path: info.outputPath('coding-list.png') })
  expect((await rows.locator('.ntp-text').allInnerTexts()).map((x) => x.trim())).toEqual(['asks', 'finished', 'running', 'newer', 'older'])
})

test('the coding model picker lists models, not harnesses', async ({ page }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // the fixture server has no coding config yet
  await page.locator('.rail .rail-bot').nth(1).click()
  await openSessions(page)
  await page.getByTestId('ncs').getByRole('button', { name: /^Model:/ }).click()
  const card = page.getByRole('dialog', { name: 'Choose the model' })
  await expect(card.getByRole('option', { name: 'Opus' })).toBeVisible()
  await expect(card.getByRole('option', { name: 'Fake Codex 1' })).toBeVisible() // another engine's model, in the same list
  await expect(card).not.toContainText(/Claude Code|Codex CLI/)
  await page.screenshot({ path: info.outputPath('picker.png') })
  await card.getByRole('option', { name: 'Fake Codex 1' }).click()
  await expect(page.getByTestId('ncs').getByRole('button', { name: /^Model: Fake Codex 1/ })).toBeVisible()
})
