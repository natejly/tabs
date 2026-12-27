import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { deleteBotsItCreates, expect, shownChat, test } from '../fixtures'
import { shotPath } from '../shot'

// The chat's look, measured: nothing lies under something else, words are readable, numbers agree, nothing is said twice.

test.describe.configure({ timeout: 120_000 })
deleteBotsItCreates()

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const settings = async (env: Env, patch: Record<string, unknown>) => call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...patch })

const me = (text: string) => ({ kind: 'user_message', text, initiator: 'user' })
const say = (text: string) => ({ kind: 'assistant_text', text, streaming: false })
const widget = (type: string, data: unknown) => ({ kind: 'widget', pluginId: 'core', type, data, fallback: 'card', state: 'active' })
const approval = (presentation: { title: string }) => ({ kind: 'approval', approvalId: 'dz1', toolUseId: 'dz1', surface: 'writes', title: presentation.title, summary: 'Delete an event', detail: '', status: 'pending', actionHash: 'h', presentation, expiresAt: Date.now() + 11 * 3_600_000 })
const TALK = Array.from({ length: 12 }, (_, i) => [me(`Question ${i + 1} about the deposit`), say('The deposit is $2,150 and the agent holds it until you leave.\n\nThey return it within ten days once you both agree on the condition of the flat.')]).flat()
const PLAN = { kind: 'plan', todos: [{ id: 's1', content: 'Find venues', status: 'completed' }, { id: 's2', content: 'Request quotes', status: 'in_progress' }, { id: 's3', content: 'Email the venue', status: 'pending' }] }

/** A new Bot, opened, whose transcript is the given entries (none: the real one). */
async function open(page: Page, env: Env, bodies?: unknown[]): Promise<ReturnType<typeof shownChat>> {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Nora' })
  if (bodies) {
    const sessionId = (await call(env, 'GET', '/api/agents') as any[]).find((a) => a.id === bot.id).currentSessionId
    const entries = bodies.map((body, i) => ({ seq: i + 1, updatedSeq: i + 1, entryId: `dz${i}`, agentId: bot.id, sessionId, createdAt: Date.now() - 3_600_000 + i * 20_000, body }))
    await page.addInitScript(({ id, entries }) => {
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        return url.includes(`/api/agents/${id}/transcript`) && !url.includes('/find') ? new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } }) : orig(input, init)
      }
    }, { id: bot.id, entries })
  }
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const c = shownChat(page)
  await expect(c.in(bodies ? '.bubble.user' : '.assistant').first()).toBeVisible()
  return c
}
const box = async (l: Locator) => (await l.boundingBox())!
/** The point in the middle of an element belongs to it, so a click reaches it. */
const reachable = (l: Locator) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })
/** The contrast between two of an element's painted colours (any CSS colour, drawn over `under`). */
const contrast = (l: Locator, on: string) => l.evaluate((e, on) => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const lum = (...layers: string[]) => {
    c.clearRect(0, 0, 1, 1)
    for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1) }
    const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const under = getComputedStyle(e.closest(on)!).backgroundColor
  const cs = getComputedStyle(e)
  const [a, b] = [lum(under, cs.color), lum(under)].sort((x, y) => y - x)
  return (a! + 0.05) / (b! + 0.05)
}, on)
async function shoot(page: Page, name: string, info: TestInfo) {
  const path = shotPath('design-chat', `${name}-${info.project.name}.png`)
  mkdirSync(dirname(path), { recursive: true })
  await page.screenshot({ path })
}

test.beforeEach(async ({ env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: '.*' }) // a made-up transcript has no server side to answer for it
  await settings(env, { composerControls: 'simple', showBotToolCalls: false })
})
test.afterAll(async ({ env }) => { await settings(env, { composerControls: 'full', showBotToolCalls: true }) })

test('find in chat: its buttons take the click, and it hides no message', async ({ page, env }, info) => {
  const c = await open(page, env, TALK)
  await page.keyboard.press('ControlOrMeta+f')
  const bar = c.in('.find-bar')
  await expect(bar).toBeVisible()
  for (const name of ['Previous match', 'Next match', 'Close find']) expect(await reachable(bar.getByRole('button', { name, exact: true })), name).toBe(true)
  await c.transcript.evaluate((e) => { e.scrollTop = 0 })
  const b = await box(bar), first = await box(c.in('.bubble.user').first())
  expect(first.y).toBeGreaterThanOrEqual(b.y + b.height)
  expect(first.y - b.y - b.height).toBeLessThan(40) // and no empty band is left between them
  await shoot(page, 'find', info)
  await bar.getByRole('button', { name: 'Close find' }).click()
  await expect(bar).toHaveCount(0)
})

test('approval: the warning is on the card, and the key hints cover no word', async ({ page, env }, info) => {
  const warning = "Couldn't confirm what this will change. Check the ids in Details before you approve."
  const c = await open(page, env, [me('Move the review.'), approval({ title: 'Delete an event?', items: [{ icon: 'calendar', primary: 'evt_8f3a2c' }], warning } as { title: string })])
  const card = c.in('.approval').first()
  const details = card.getByRole('button', { name: 'Details' })
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await expect(card.getByText(warning)).toBeVisible()
  await expect(details.locator('svg')).toBeVisible()
  const hint = card.getByText('From the message box:')
  expect((await box(hint)).width).toBeLessThanOrEqual(1) // read out, not shown
  const approve = card.getByRole('button', { name: /^Approve/ })
  await expect.poll(async () => { const y = (await box(approve)).y; await page.waitForTimeout(150); return (await box(approve)).y - y }).toBe(0) // the card has settled in
  const before = await box(approve)
  await approve.focus()
  await page.waitForTimeout(300)
  expect(await box(approve)).toEqual(before) // a button that moves could slide under a pointer aimed at the other one
  for (const kbd of await card.locator('.approval-actions .kbd').all()) {
    await expect(kbd).toBeVisible()
    const k = await box(kbd)
    for (const b of await card.locator('.approval-actions button').all()) expect(k.y + k.height).toBeLessThanOrEqual((await box(b)).y + 1)
  }
  await details.click()
  await expect(card.getByText('evt_8f3a2c').last()).toBeVisible()
  await expect(card.getByText(warning)).toHaveCount(1)
  await shoot(page, 'approval', info)
})

test('commands: a short list with plain names, clear of the top row', async ({ page, env }, info) => {
  const c = await open(page, env)
  await c.box.fill('/')
  const list = page.locator('.slash-list')
  await expect(list).toBeVisible()
  const h = page.viewportSize()?.height ?? await page.evaluate(() => innerHeight)
  const b = await box(list)
  expect(b.height).toBeLessThanOrEqual(Math.min(320, h / 2) + 12)
  expect(b.y).toBeGreaterThan(44)
  await page.keyboard.press('ArrowUp') // the last row, from the first
  const last = list.locator('[role="option"]').last()
  await expect(last).toHaveAttribute('aria-selected', 'true')
  const r = await box(last)
  expect(r.y + r.height).toBeLessThanOrEqual(b.y + b.height)
  const text = await list.innerText()
  expect(text).not.toMatch(/boathouse/i)
  expect(text).not.toMatch(/\/(pptx|docx|xlsx)|Use when/)
  expect(text).toContain('PowerPoint')
  await shoot(page, 'commands', info)
  await c.box.fill('/power')
  await expect(list.locator('[role="option"]').first()).toContainText('PowerPoint') // found by the name it shows
})

test('message box: Send is grey until there is something to send; the arrow down stands clear of the plan', async ({ page, env }, info) => {
  const c = await open(page, env, [...TALK, PLAN, approval({ title: 'Delete an event?' })])
  const send = c.in('.cshell-send')
  await expect(send).toBeDisabled()
  const paint = () => send.evaluate((e) => getComputedStyle(e).backgroundColor)
  const off = await paint()
  const dock = c.in('.sp-dock')
  await c.transcript.evaluate((e) => { e.scrollTop = 100 })
  const jump = page.locator('.jump-latest:visible')
  await expect(jump).toBeVisible()
  await expect.poll(async () => { const [j, d] = [await box(jump), await box(dock)]; return d.y - j.y - j.height }).toBeGreaterThanOrEqual(8)
  expect(await reachable(jump)).toBe(true)
  await shoot(page, 'plan', info)
  await c.in('.sp-bar').click() // a waiting approval folds the plan, and a click still opens it
  await expect(dock).toHaveClass(/open/)
  await expect(dock.getByText('Email the venue')).toBeVisible()
  await c.box.fill('Hello')
  await expect(send).toBeEnabled()
  await expect.poll(paint).not.toBe(off)
})

test('a failed turn says so once, in the chat, with Try again', async ({ page, env }, info) => {
  const was = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ bad: { match: 'break please', tool: '', input: {}, failWith: 'overloaded_error: no answer' }, ...JSON.parse(was) }))
  try {
    const c = await open(page, env)
    await c.box.fill('break please')
    await c.box.press('Enter')
    const line = c.in('.error-entry')
    await expect(line).toBeVisible({ timeout: 40_000 })
    const again = line.getByRole('button', { name: 'Try again' })
    await expect(again).toBeVisible() // nothing to open first
    const words = (await line.locator('.grow').evaluate((e) => e.firstChild!.textContent!)).trim()
    expect(words.length).toBeGreaterThan(5)
    const l = await box(line), b = await box(again)
    expect(Math.abs(l.y + l.height / 2 - b.y - b.height / 2)).toBeLessThanOrEqual(1.5)
    await page.waitForTimeout(1500)
    await expect(page.locator('[data-sileo-toast]')).toHaveCount(0)
    await shoot(page, 'error', info)
  } finally { writeFileSync(env.fakeScript, was) }
})

test('bubbles: one text size, both sides visible, Show more readable and in line', async ({ page, env }, info) => {
  const c = await open(page, env, [me(Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long note about the lease`).join('\n')), say('Done, it is in your Library.')])
  const mine = c.in('.bubble.user').first(), theirs = c.in('.assistant').first()
  const size = (l: Locator) => l.evaluate((e) => getComputedStyle(e).fontSize)
  expect(await size(mine)).toBe('15px')
  expect(await size(theirs.locator('p').first())).toBe('15px')
  const more = mine.getByRole('button', { name: /^Show/ })
  await more.scrollIntoViewIfNeeded()
  expect(await contrast(more, '.bubble.user')).toBeGreaterThanOrEqual(4.5)
  const left = (l: Locator) => l.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().x })
  expect(Math.abs(await left(more) - await left(mine.locator('.pre-wrap')))).toBeLessThanOrEqual(1)
  await shoot(page, 'bubbles', info)
})

test('cards: even gaps, Other and Send on one line, one clear way to add a routine', async ({ page, env }, info) => {
  const c = await open(page, env, [me('Set the week up.'),
    widget('core.choice', { title: 'Which day suits?', options: [{ id: 'a', label: 'Thursday' }, { id: 'b', label: 'Friday' }] }),
    widget('core.confirm', { title: 'Book the back room?', label: 'Book it' }),
    { kind: 'suggestion', suggestionId: 'dz', suggestionKind: 'routine', title: 'New routine', reason: 'You asked three times this month.', status: 'open', payload: { kind: 'routine', name: 'Rent check', cron: '0 9 1 * *', prompt: 'Check the rent.' } }])
  const [choice, confirm] = [c.in('.entry-widget').nth(0), c.in('.entry-widget').nth(1)]
  const a = await box(choice), b = await box(confirm)
  expect(Math.round(b.y - a.y - a.height)).toBe(8)
  const other = await box(choice.getByLabel('Other answer')), send = await box(choice.getByRole('button', { name: 'Send' }))
  expect(Math.abs(other.y + other.height / 2 - send.y - send.height / 2)).toBeLessThanOrEqual(1)
  expect(await c.in('.suggestion .approval-actions button').allInnerTexts()).toEqual(['Dismiss', 'Edit first', 'Add routine'])
  await shoot(page, 'cards', info)
})

test('context: the heading and the rows add up to the same number', async ({ page, env }, info) => {
  await settings(env, { composerControls: 'full' })
  const c = await open(page, env)
  await c.in('.ctx-btn').click()
  const pop = c.in('.ctx-pop')
  await expect(pop).toBeVisible()
  const total = Number((await pop.locator('.ctx-head span').innerText()).split('/')[0]!.replace(/\D/g, ''))
  const rows = (await pop.locator('.ctx-list .num').allInnerTexts()).map((s) => (s.endsWith('k') ? Number(s.slice(0, -1)) * 1000 : Number(s)))
  expect(total).toBeGreaterThan(0)
  expect(Math.abs(total - rows.reduce((x, y) => x + y, 0))).toBeLessThan(500 * rows.length) // each row is rounded
  await shoot(page, 'context', info)
})

test('crew: empty Files is one line, with no Trash to look into', async ({ page }, info) => {
  await page.reload()
  await page.locator('.rail-folder').first().click()
  await page.locator('.top-rail [data-testid="chat-identity"]').first().click()
  const files = page.locator('.pane-section, section').filter({ hasText: 'No files yet' }).last()
  await expect(files.getByText('No files yet. Drop one here.')).toBeVisible()
  await expect(files.getByRole('button', { name: /Trash|Upload/ })).toHaveCount(0)
  await shoot(page, 'crew-files', info)
})

test('loading: two plain bubbles, and only after a moment', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Slow' })
  await page.addInitScript((id) => {
    const orig = window.fetch.bind(window)
    window.fetch = (input, init) => ((typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).includes(`/api/agents/${id}/transcript`) ? new Promise(() => {}) : orig(input, init))
  }, bot.id)
  await page.reload()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const wait = shownChat(page).in('.chat-loading')
  await expect(wait).toHaveAttribute('aria-busy', 'true')
  expect(await wait.evaluate((e) => getComputedStyle(e).animationDelay)).toBe('0.3s')
  await expect(wait.locator('> *')).toHaveCount(2)
  await expect(wait.locator('img, svg, .skeleton')).toHaveCount(0)
  await page.waitForTimeout(700)
  await shoot(page, 'loading', info)
})
