import { expect, openBotChat, test } from '../fixtures'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { call } from '../chatfix'

// r7 polish: one short toast per ask, long Bot name pill, rail scroll cue, Library empty copy.
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/r7-polish'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const tag = (size: { width: number }, theme: string) => `${size.width}-${theme}`
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'r7-write': { match: 'r7 write file', tool: 'box_write_file', input: { path: 'r7.txt', content: 'hello' } }, ...JSON.parse(before) }, null, 2))
  mkdirSync(SHOTS, { recursive: true })
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('one ask shows one toast, and the Stage toast hands over to the bell', async ({ page, env, theme, size }) => {
  test.setTimeout(90_000)
  const s = await call(env, 'GET', '/api/settings')
  await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  const bots = (await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  const other = bots.find((b) => b.name === 'Bot 09')!
  try {
    await openBotChat(page, 'Bot 08')
    await page.keyboard.press(`${MOD}+t`)
    await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
    await call(env, 'POST', '/api/sendPrompt', { agentId: other.id, text: 'r7 write file', messageId: crypto.randomUUID() })
    const stageToast = page.getByTestId('needs-toast')
    await expect(stageToast).toContainText('Bot 09 needs you', { timeout: 20_000 })
    await page.waitForTimeout(2000) // past the Waiting toast's batch window
    await page.screenshot({ path: `${SHOTS}/f3-toast-${tag(size, theme)}.png` })
    await expect(page.locator('[data-sileo-toast]').filter({ hasText: 'Bot 09 needs you' })).toHaveCount(0) // not twice
    await expect(stageToast).toHaveCount(0, { timeout: 15_000 }) // gone on its own while the ask is still open
    expect(((await call(env, 'GET', '/api/approvals')) as unknown[]).length).toBeGreaterThan(0)
  } finally {
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }).catch(() => {})
  }
})

test('a very long Bot name ellipsizes in the title pill; the rail has no scroll gradient', async ({ page, env, theme, size }) => {
  const name = 'The Extremely Long Named Research and Customer Success Assistant Bot Number One of Many'
  await call(env, 'POST', '/api/agents', { name })
  await openBotChat(page, name)
  const pill = page.getByTestId('chat-identity').first()
  await expect(pill).toBeVisible()
  const w = (await pill.boundingBox())!.width
  expect(w).toBeLessThanOrEqual(270)
  expect(await pill.locator('.chat-id-name').evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  const bg = await page.locator('.rail-scroll').first().evaluate((e) => getComputedStyle(e).backgroundImage)
  expect(bg).toBe('none') // the scroll-cue gradient was removed with the rail polish (#1236)
  await page.screenshot({ path: `${SHOTS}/f4-f5-longbot-${tag(size, theme)}.png` })
})

test('the Library empty state says what goes there', async ({ page, theme, size }) => {
  await page.locator('.rail').getByRole('button', { name: 'Library' }).click()
  const empty = page.locator('.empty-state', { hasText: 'No files yet' })
  if (await empty.count()) {
    await expect(empty).toContainText('Ask a Bot to write one')
    await page.screenshot({ path: `${SHOTS}/f8-library-empty-${tag(size, theme)}.png` })
  }
})
