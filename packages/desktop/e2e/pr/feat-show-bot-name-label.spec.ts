import { expect, openBotChat, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings > General > Chat > "Show Bot names": a quiet name above each run of a Bot's replies in a one-Bot chat. Off by default.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

const SWITCH = 'Show Bot names'
const NAME = 'Bot 12'
const toggle = async (page: Page, on: boolean) => {
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name: SWITCH })
  await expect(sw).toBeVisible()
  if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', String(on))
}
const setViaApi = (env: { url: string; token: string }, on: boolean) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ showBotNames: on }) })

let before = ''
test.beforeEach(({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'names-one': { match: 'botname one', tool: '', input: {}, steps: [{ tool: 'calendar_list', input: {} }], final: 'Name check one finished.' },
    'names-two': { match: 'botname two', tool: '', input: {}, steps: [{ tool: 'calendar_list', input: {} }], final: 'Name check two finished.' },
  }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before); await setViaApi(env, false) })

test('Bot chat: the name shows once per run, again after the owner speaks, live, and persists', async ({ page, env, theme, size }) => {
  test.setTimeout(150_000)
  const say = async (text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }
  const tails = page.locator('.transcript:visible .bub-agent.bub-tail')
  let runs0 = 0
  const labels = page.locator('.transcript:visible .sender-name.solo')
  const shot = (name: string) => page.locator('.transcript:visible').last().screenshot({ path: shotPath('show-bot-name-label', `${name}-${theme}${size.width < 1000 ? '-small' : ''}.png`) })

  await test.step('default: off, no label above a reply', async () => {
    await openSettingsPage(page, 'General')
    await expect(page.getByRole('switch', { name: SWITCH })).toHaveAttribute('aria-checked', 'false')
    await openBotChat(page, NAME)
    await say('botname one')
    await expect(page.getByText('Name check one finished.')).toBeVisible({ timeout: 30_000 })
    await expect(labels).toHaveCount(0)
  })

  await test.step('on: one label, above the reply and aligned with its text', async () => {
    await toggle(page, true)
    await openBotChat(page, NAME)
    await expect(labels.last()).toHaveText(NAME)
    await expect(labels).toHaveCount(await tails.count()) // one per run: the bubble that closes a run counts it
    await expect(labels.last()).toBeVisible()
    runs0 = await labels.count()
    const l = await labels.last().boundingBox(), reply = await page.locator('.bub-agent .assistant', { hasText: 'Name check one finished.' }).boundingBox()
    expect(l && reply && l.y + l.height <= reply.y + 1 && reply.y - (l.y + l.height) <= 100, 'above its turn').toBe(true)
    expect(Math.abs(l!.x - (reply!.x + 12))).toBeLessThanOrEqual(1) // the bubble's text edge
    await expect(page.locator('.bub-user .sender-name')).toHaveCount(0) // the owner's own bubble has none
  })

  await test.step('after an owner message the next reply opens a new run with its own label', async () => {
    await say('botname two')
    await expect(page.getByText('Name check two finished.')).toBeVisible({ timeout: 30_000 })
    await expect(labels).toHaveCount(runs0 + 1)
    await expect(labels).toHaveCount(await tails.count())
    // the turn ran a tool: the name heads the tool row, not the reply under it
    const lb = await labels.last().boundingBox(), fb = await page.locator('.transcript:visible .bot-fold').last().boundingBox(), rb = await page.locator('.bub-agent .assistant', { hasText: 'Name check two finished.' }).boundingBox()
    expect(lb!.y + lb!.height, 'name above the tool row').toBeLessThanOrEqual(fb!.y + 1)
    expect(fb!.y, 'tool row above the reply').toBeLessThan(rb!.y)
    await shot('chat')
  })

  await test.step('tool calls hidden: the name sits above the reply', async () => {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ showToolCalls: false }) })
    await openBotChat(page, NAME)
    await expect(page.locator('.transcript:visible .bot-fold')).toHaveCount(0)
    await expect(labels).toHaveCount(runs0 + 1)
    const lb = await labels.last().boundingBox(), rb = await page.locator('.bub-agent .assistant', { hasText: 'Name check two finished.' }).boundingBox()
    expect(rb!.y - (lb!.y + lb!.height)).toBeLessThanOrEqual(8)
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ showToolCalls: true }) })
    await openBotChat(page, NAME)
  })

  await test.step('a long name truncates with an ellipsis and a tooltip', async () => {
    const long = 'A very long Bot name that would never fit on one line of this chat'
    await labels.first().evaluate((el, t) => { el.textContent = t; el.setAttribute('title', t) }, long)
    const m = await labels.first().evaluate((el) => ({ over: el.scrollWidth > el.clientWidth, ell: getComputedStyle(el).textOverflow, ws: getComputedStyle(el).whiteSpace, h: el.getBoundingClientRect().height }))
    expect(m).toMatchObject({ over: true, ell: 'ellipsis', ws: 'nowrap' })
    expect(m.h).toBeLessThanOrEqual(16)
    await shot('chat-long-name')
  })

  await test.step('persists across a reload', async () => {
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBotChat(page, NAME)
    await expect(labels).toHaveCount(runs0 + 1)
    await expect(labels.last()).toHaveText(NAME)
  })

  await test.step('off again: the labels go without a reload', async () => {
    await toggle(page, false)
    await openBotChat(page, NAME)
    await expect(labels).toHaveCount(0)
    await expect(page.getByText('Name check two finished.')).toBeVisible()
  })
})
