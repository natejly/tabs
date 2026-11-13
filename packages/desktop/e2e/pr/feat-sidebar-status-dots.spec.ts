import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

// SIDEBAR_SHOTS=<dir> saves a sidebar screenshot per theme; SIDEBAR_SHOT_TAG names it (before|after).
const SHOTS = process.env.SIDEBAR_SHOTS
const TAG = process.env.SIDEBAR_SHOT_TAG ?? 'after'
const ENTRIES = {
  'sbdots-fail': { match: 'sbdots fail', tool: 'calendar_list', input: {}, failWith: 'Scripted sidebar failure' },
  'sbdots-hold': { match: 'sbdots hold', tool: 'calendar_list', input: {}, holdMs: 25_000 },
  'sbdots-danger': { match: 'sbdots danger', tool: 'box_write_file', input: { path: 'sbdots.txt', content: 'hello' } },
}
type Env = { url: string; token: string; fakeScript: string }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  })
let before = ''
let saved: Record<string, unknown> | undefined
let plugins: string[] | undefined
let needId = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2)) })
test.afterEach(async ({ page, env }) => {
  writeFileSync(env.fakeScript, before)
  await page.emulateMedia({ reducedMotion: null })
  await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
  if (saved) await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...saved })
  saved = undefined
  if (plugins && needId) await call(env, 'PATCH', `/api/agents/${needId}`, { plugins }).catch(() => {})
  plugins = undefined
})

/** Computed background of a token, so the check follows the theme. */
const tok = (page: Page, v: string) => page.evaluate((x) => { const e = document.createElement('i'); e.style.background = `var(${x})`; document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c }, v)
const bg = (l: ReturnType<Page['locator']>) => l.evaluate((e) => getComputedStyle(e).backgroundColor)

test('one status mark per row: unread accent, error red, needs-you warn, running still under reduced motion; long names fade', async ({ page, env }) => {
  test.setTimeout(120_000)
  const agents = (await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  const id = (n: string) => agents.find((a) => a.name === n)!.id
  const [unreadId, errId, runId] = [id('Bot 05'), id('Bot 10'), id('Bot 12')] as [string, string, string]
  needId = id('Bot 11')
  const cfg = await call(env, 'GET', '/api/settings')
  saved = { approvalModes: cfg.approvalModes, assistant: cfg.assistant, autonomyOverride: cfg.autonomyOverride }
  await call(env, 'PUT', '/api/settings', { ...cfg, autonomyOverride: true, assistant: { ...cfg.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(cfg.approvalModes).map((k) => [k, 'needs-approval'])) })
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const row = (i: string) => page.locator(`.rail-rows .rail-row[data-id="${i}"]`)
  const send = (agentId: string, text: string) => call(env, 'POST', '/api/sendPrompt', { agentId, text, messageId: crypto.randomUUID() })

  await row(id('Bot 01')).click() // keep the others inactive
  await call(env, 'PATCH', `/api/agents/${unreadId}`, { markedUnread: true })
  await expect(row(unreadId).locator('.row-dot.unread')).toHaveCount(1) // the event stream is up (the mark rides an agent event): a failure sent before it connects is never seen, since the failed-chat list loads once
  await send(errId, 'sbdots fail')
  const needBot = (await call(env, 'GET', '/api/agents') as { id: string; plugins?: string[] }[]).find((x) => x.id === needId)!
  plugins = needBot.plugins ?? []
  await call(env, 'PATCH', `/api/agents/${needId}`, { plugins: [...new Set([...plugins, 'computer'])] }) // box tools are off by default
  await send(needId, 'sbdots danger')
  await send(runId, 'sbdots hold')
  await expect.poll(async () => ((await call(env, 'GET', '/api/approvals')) as { agentId: string }[]).some((x) => x.agentId === needId), { timeout: 30_000 }).toBe(true)
  if (TAG !== 'before') await expect(row(errId).locator('.row-dot.error')).toHaveCount(1, { timeout: 30_000 })
  if (TAG !== 'before') await expect(row(runId).locator('.row-dot.running')).toHaveCount(1, { timeout: 30_000 })
  if (TAG !== 'before') await expect(row(needId).locator('.row-dot.needs')).toHaveCount(1, { timeout: 30_000 })

  if (TAG === 'before') await page.waitForTimeout(8000) // the pre-change build has no .row-dot to wait on
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    await row(unreadId).scrollIntoViewIfNeeded()
    await page.waitForTimeout(600)
    const theme = await page.evaluate(() => (document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')))
    await page.locator('.rail').screenshot({ path: `${SHOTS}/${TAG}-${theme}.png` })
  }

  const [accent, bad, warn] = await Promise.all([tok(page, '--accent'), tok(page, '--bad'), tok(page, '--warn')])
  await test.step('unread done: accent, no red, one mark', async () => {
    const dots = row(unreadId).locator('.row-dot')
    await expect(dots).toHaveCount(1)
    await expect(dots).toHaveClass(/unread/)
    expect(await bg(dots)).toBe(accent)
    expect(await bg(dots)).not.toBe(bad)
    await expect(dots).toHaveAccessibleName('Unread messages')
  })
  await test.step('error: red, one mark, even though the failed chat is also unread', async () => {
    const dots = row(errId).locator('.row-dot')
    await expect(dots).toHaveCount(1)
    expect(await bg(dots)).toBe(bad)
    await expect(dots).toHaveAccessibleName('Hit an error')
  })
  await test.step('pending approval: warn', async () => {
    const dots = row(needId).locator('.row-dot')
    await expect(dots).toHaveCount(1)
    expect(await bg(dots)).toBe(warn)
    await expect(dots).toHaveAccessibleName('Needs your OK')
  })
  await test.step('running: animated normally, static under reduced motion', async () => {
    const dot = row(runId).locator('.row-dot.running')
    await expect(dot).toHaveAccessibleName(/^(Drive|Coming forward)$/)
    const anim = () => dot.evaluate((e) => getComputedStyle(e).animationName)
    expect(await anim()).not.toBe('none')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(anim).toBe('none')
  })
  await test.step('long names fade out instead of an ellipsis', async () => {
    const long = page.locator('.rail-rows .rail-row b', { hasText: 'Quarterly Financial' })
    await long.scrollIntoViewIfNeeded()
    const s = await long.evaluate((e) => { const c = getComputedStyle(e); return { mask: c.maskImage, ellipsis: c.textOverflow === 'ellipsis', clipped: e.scrollWidth > e.clientWidth } })
    expect(s.mask).toContain('linear-gradient')
    expect(s.ellipsis).toBe(false)
    expect(s.clipped).toBe(true)
  })
})

test('Bench row actions: hidden at rest, shown on hover and on keyboard focus (still in the tab order)', async ({ page, env }) => {
  const parked = (await call(env, 'GET', '/api/agents') as { id: string; name: string }[]).find((a) => a.name === 'Throwaway')!
  await call(env, 'POST', `/api/agents/${parked.id}/archive`, { archived: true })
  try {
    await page.keyboard.press('ControlOrMeta+Shift+t')
    await expect(page.getByText('Dev mode on')).toBeVisible()
    await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '72'))
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator('.rail-bench[data-id="bench"]').click()
    const rowEl = page.locator('.bench-row').filter({ hasText: 'Throwaway' })
    const actions = rowEl.locator('.bench-actions')
    const op = () => actions.evaluate((e) => getComputedStyle(e).opacity)
    await expect(rowEl).toBeVisible()
    await page.mouse.move(2, 2)
    await expect.poll(op).toBe('0')
    expect(await actions.evaluate((e) => getComputedStyle(e).display)).not.toBe('none')
    await rowEl.hover()
    await expect.poll(op).toBe('1')
    await page.mouse.move(2, 2)
    await expect.poll(op).toBe('0')
    await rowEl.locator('.bench-open').focus()
    await page.keyboard.press('Tab') // into the hidden actions: focus-within reveals them
    await expect(actions.getByRole('button').first()).toBeFocused()
    await expect.poll(op).toBe('1')
  } finally {
    await call(env, 'POST', `/api/agents/${parked.id}/archive`, { archived: false }).catch(() => {})
  }
})
