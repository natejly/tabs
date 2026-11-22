import { expect, openBotChat, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// Chat friction pass 2026-11-22: stop on the send button, stopped marker, steer/queue chip and a free Enter, the handoff card's wording, wide code blocks, the Library title.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/chat-fix-shots'
const WIDE = '```ts\nconst veryLongLine = "this line is intentionally very long to test horizontal overflow inside a code block in the chat bubble and then some more words to make it clearly wider than the bubble" + total([1,2,3])\n```\n'
const ENTRIES = {
  'ff-hold': { match: 'ff hold calendar', tool: 'calendar_list', input: {}, holdMs: 60_000 },
  'ff-wide': { match: 'ff wide code', tool: '', input: {}, reply: WIDE },
  'ff-write': { match: 'ff write file', tool: 'box_write_file', input: { path: 'ff.txt', content: 'hello' } },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
  mkdirSync(SHOTS, { recursive: true })
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const auth = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const tag = (size: { width: number }, theme: string) => `${size.width}-${theme}`
const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
async function ask(page: Page, bot: string, text: string) {
  await openBotChat(page, bot)
  await box(page).fill(text)
  await box(page).press('Enter')
}

test('the send button becomes Stop while a reply runs, and typing turns it back into Send', async ({ page, size, theme }) => {
  await ask(page, 'Bot 10', 'ff hold calendar')
  await expect(page.locator('.typing-row')).toContainText(/Reading your calendar/, { timeout: 20_000 })
  const stop = page.getByRole('button', { name: /^Stop \(/ })
  await expect(stop).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop this reply' })).toHaveCount(0) // the owner removed that button on purpose
  await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-stop-button.png` })
  await box(page).fill('hello')
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toBeVisible()
  await box(page).fill('')
  const req = page.waitForRequest((r) => /\/api\/interrupt$/.test(r.url()) && r.method() === 'POST', { timeout: 5000 })
  await stop.click()
  await req
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 15_000 })
})

test('a message sent while the Bot works says Steered, and a further Enter is not swallowed', async ({ page, size, theme }) => {
  await ask(page, 'Bot 11', 'ff hold calendar')
  await expect(page.locator('.typing-row')).toContainText(/Reading your calendar/, { timeout: 20_000 })
  await box(page).fill('steer: actually do something else')
  await box(page).press('Enter')
  const bubble = page.locator('.row-user', { hasText: 'steer: actually do something else' })
  await expect(bubble.locator('.steer-chip')).toHaveText(/Steered|Queued|Steering/, { timeout: 10_000 })
  // Before: the second Enter returned early while the first send waited on the server's triage, and the text stayed in the box.
  await box(page).fill('second message')
  await box(page).press('Enter')
  await expect(box(page)).toHaveValue('', { timeout: 3000 })
  await expect(page.locator('.row-user', { hasText: 'second message' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-steer-chip.png` })
  await page.keyboard.press(`${MOD}+.`)
})

test('a reply stopped mid-stream carries a Stopped marker', async ({ page, env, size, theme }) => {
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: auth(env) })).json() as { id: string; name: string }[]
  const id = bots.find((b) => b.name === 'Bot 12')!.id
  await ask(page, 'Bot 12', 'words '.repeat(150))
  // Stop from the server side the moment the reply is streaming (the renderer is throttled behind the window and can see it late).
  await expect.poll(async () => {
    const tr = await (await fetch(`${env.url}/api/agents/${id}/transcript`, { headers: auth(env) })).json() as any
    return (tr.entries ?? tr).some((e: any) => e.body.kind === 'assistant_text' && e.body.streaming)
  }, { timeout: 15_000, intervals: [30] }).toBe(true)
  await fetch(`${env.url}/api/interrupt`, { method: 'POST', headers: auth(env), body: JSON.stringify({ agentId: id }) })
  await expect(page.locator('.stopped-mark')).toHaveText('Stopped', { timeout: 15_000 })
  await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-stopped-reply.png` })
})

test('a denied approval reads as its own Bot and tool in the Needs you card', async ({ page, env, size, theme }) => {
  const s = await (await fetch(`${env.url}/api/settings`, { headers: auth(env) })).json() as any
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth(env), body: JSON.stringify({ ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) }) })
  try {
    await ask(page, 'Bot 06', 'ff write file')
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await card.getByRole('button', { name: /Not now/ }).first().click()
    const needs = page.locator('.wg-meta-line', { hasText: 'Needs you' })
    await expect(needs).toBeVisible({ timeout: 15_000 })
    await expect(needs).not.toContainText("Tabs's computer")
    await expect(needs).toContainText("Bot 06's computer")
    // any Auto-check note is fully readable (wraps instead of ending in an ellipsis)
    for (const n of await page.locator('.wg-meta-line', { hasText: 'Auto mode could not check' }).all()) expect(await n.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
    // Bot 02's chat does not get Bot 06's card
    await openBotChat(page, 'Bot 02')
    await expect(page.locator('.wg-meta-line', { hasText: "Bot 06's computer" })).toHaveCount(0)
    await openBotChat(page, 'Bot 06')
    await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-needs-you.png` })
  } finally {
    await fetch(`${env.url}/api/approvals/deny-all`, { method: 'POST', headers: auth(env) }).catch(() => {})
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth(env), body: JSON.stringify(s) })
  }
})

test('a code block wider than the bubble shows a scrollbar, not just a clipped line', async ({ page, size, theme }) => {
  await ask(page, 'Bot 07', 'ff wide code')
  const pre = page.locator('.assistant .codeblock pre').last()
  await expect(pre).toBeVisible({ timeout: 15_000 })
  expect(await pre.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  expect(await pre.evaluate((e) => getComputedStyle(e).scrollbarWidth)).toBe('thin')
  await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-code-scroll.png` })
})

test('the Library page names itself in the window bar', async ({ page, size, theme }) => {
  await page.locator('.rail').getByRole('button', { name: 'Library' }).click()
  await expect(page.locator('.window-row .window-title')).toHaveText('Library')
  await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-library.png` })
})

// #10: the needs-you toast belongs to the Stage; with the Stage open it shows at any size, with the chat alone there is the rail badge instead.
test('the needs-you toast shows whenever the Stage is open (3 runs)', async ({ page, env, size, theme }) => {
  const s = await (await fetch(`${env.url}/api/settings`, { headers: auth(env) })).json() as any
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth(env), body: JSON.stringify({ ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) }) })
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: auth(env) })).json() as { id: string; name: string }[]
  const other = bots.find((b) => b.name === 'Bot 09')!
  try {
    await openBotChat(page, 'Bot 08')
    await page.keyboard.press(`${MOD}+t`) // opens the Stage on a New tab page
    await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
    for (let i = 0; i < 3; i++) {
      await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: auth(env), body: JSON.stringify({ agentId: other.id, text: 'ff write file', messageId: crypto.randomUUID() }) })
      await expect(page.getByTestId('needs-toast')).toContainText('Bot 09 needs you', { timeout: 15_000 })
      if (i === 0) await page.screenshot({ path: `${SHOTS}/after-${tag(size, theme)}-needs-toast.png` })
      await fetch(`${env.url}/api/approvals/deny-all`, { method: 'POST', headers: auth(env) })
      await expect(page.getByTestId('needs-toast')).toHaveCount(0, { timeout: 15_000 })
    }
  } finally {
    await fetch(`${env.url}/api/approvals/deny-all`, { method: 'POST', headers: auth(env) }).catch(() => {})
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth(env), body: JSON.stringify(s) })
  }
})
