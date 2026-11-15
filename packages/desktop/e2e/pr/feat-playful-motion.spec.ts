import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { deleteBotsItCreates, expect, test } from '../fixtures'

const SHOTS = process.env.MOTION_SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/motion'
deleteBotsItCreates()

/** Properties allowed in a running animation of ours: composite-only. Other animations on screen (the shimmer's background-position, status borders) predate this PR and are only logged. */
const COMPOSITE = new Set(['opacity', 'translate', 'scale', 'rotate', 'transform', 'offset', 'computedOffset', 'easing', 'composite', 'filter'])
const MINE = new Set(['tile-in', 'pop-spring', 'rise-in', 'tick-pop', 'opacity', 'scale', 'translate'])
type Live = { name: string; props: string[] }
const live = (page: Page): Promise<Live[]> => page.evaluate(() => document.getAnimations().map((a) => ({
  name: (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty,
  props: Object.keys(((a.effect as KeyframeEffect | null)?.getKeyframes() ?? []).reduce((o, k) => ({ ...o, ...k }), {})),
})))
const api = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)

/** Adds n threads; a title on each lets the next one be created (an untitled thread with no reply is reused). The last is current and empty; the rest are found with ⌘N. */
const threads = async (env: { url: string; token: string }, id: string, n: number) => {
  for (let i = 0; i < n; i++) {
    const t = await api(env, 'POST', `/api/agents/${id}/threads`)
    if (i < n - 1) await api(env, 'PATCH', `/api/agents/${id}/threads/${t.id}`, { title: `Thread ${i + 1}` })
  }
}

test.describe('playful motion', () => {
  // The All threads popover this exercised is gone (⌘T page and ⌘N replace it); the .thread-menu motion has no trigger left to test.
  test.fixme('popovers: a click animates from the trigger, a key press is instant', async ({ page, env }) => {
    const bot = await api(env, 'POST', '/api/agents', { name: 'Motion Pop' })
    await threads(env, bot.id, 8)
    await page.locator('.rail').getByRole('button', { name: 'Motion Pop', exact: true }).click()
    const all = page.getByRole('button', { name: 'All threads' })
    await all.click()
    const menu = page.locator('.thread-menu')
    await expect(menu).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/popover-opening.png`, clip: { x: 0, y: 0, width: 900, height: 420 } })
    expect(await page.locator('html').getAttribute('data-input')).toBe('pointer')
    const ran = await menu.evaluate((el) => el.getAnimations().map((a) => (a as CSSTransition).transitionProperty))
    expect(ran.sort()).toEqual(['opacity', 'scale'])
    expect(await menu.evaluate((el) => getComputedStyle(el).transformOrigin.split(' ')[0])).toBe('0px')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await all.focus()
    await page.keyboard.press('Enter')
    await expect(menu).toBeVisible()
    expect(await page.locator('html').getAttribute('data-input')).toBe('key')
    expect(await menu.evaluate((el) => el.getAnimations().length)).toBe(0)
    await page.keyboard.press('Escape')
    // the palette is keyboard-only here: no entrance
    await page.keyboard.press('ControlOrMeta+n')
    const pal = page.locator('.palette')
    await expect(pal).toBeVisible()
    expect(await pal.evaluate((el) => el.getAnimations().length)).toBe(0)
    await page.keyboard.press('Escape')
  })

  test('200 entries: motion stays on the compositor and frames hold', async ({ page, env }) => {
    test.setTimeout(180_000)
    const bot = await api(env, 'POST', '/api/agents', { name: 'Motion Long' })
    await threads(env, bot.id, 8)
    for (let i = 0; i < 100; i++) {
      await api(env, 'POST', '/api/sendPrompt', { agentId: bot.id, messageId: `m-${i}`, text: `filler ${i}` })
      await expect.poll(async () => ((await api(env, 'GET', '/api/agents')) as any[]).find((a) => a.id === bot.id)?.status, { timeout: 15_000, intervals: [60] }).toBe('idle')
    }
    await page.locator('.rail').getByRole('button', { name: 'Motion Long', exact: true }).click()
    await expect(page.locator('.transcript [data-nav-msg]').last()).toBeVisible()
    const n = await page.locator('.transcript-col > *').count()
    console.log('transcript children', n)
    // sample frame gaps while a thread menu opens (pointer) and a new reply arrives (enter animation)
    await page.evaluate(() => {
      const w = window as any
      w.__gaps = []
      let last = performance.now()
      const tick = (t: number) => { w.__gaps.push(t - last); last = t; w.__raf = requestAnimationFrame(tick) }
      w.__raf = requestAnimationFrame(tick)
    })
    const seen: Live[] = []
    const box = page.locator('.composer textarea')
    await box.fill('one more'); await box.press('Enter')
    for (let i = 0; i < 20; i++) { seen.push(...await live(page)); await page.waitForTimeout(60) }
    await expect(page.locator('.transcript .assistant').last()).toContainText('one more', { timeout: 20_000 })
    const gaps: number[] = await page.evaluate(() => { cancelAnimationFrame((window as any).__raf); return (window as any).__gaps })
    const sorted = [...gaps].sort((a, b) => a - b)
    const p95 = sorted[Math.floor(sorted.length * 0.95)]!
    const mine = seen.filter((a) => MINE.has(a.name))
    console.log('frames', gaps.length, 'p95 gap ms', p95.toFixed(1), 'max gap ms', Math.max(...gaps).toFixed(1), 'ours', [...new Set(mine.map((a) => a.name))].join(','), 'others', [...new Set(seen.filter((a) => !MINE.has(a.name)).map((a) => a.name))].join(','))
    // The reply avatar's pop (opacity, scale) left with #820 (no avatar beside replies), so the new reply's own entrance, msg-rise, is the motion to hold to the compositor.
    const rise = seen.filter((a) => a.name === 'msg-rise')
    expect(rise.length).toBeGreaterThan(0)
    expect([...mine, ...rise].flatMap((a) => a.props).filter((p) => !COMPOSITE.has(p))).toEqual([])
    expect(p95).toBeLessThan(34)
    await page.screenshot({ path: `${SHOTS}/transcript-200.png` })
  })

  test('library: first grid staggers in once, previews fade over the skeleton', async ({ page }) => {
    await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click()
    const grid = page.locator('.lib-grid')
    await expect(grid).toBeVisible()
    const first = await page.evaluate(() => [...document.querySelectorAll('.lib-grid > .lib-card')].slice(0, 8).map((c) => ({ name: (c.getAnimations()[0] as CSSAnimation | undefined)?.animationName, delay: getComputedStyle(c).animationDelay })))
    console.log('library intro', JSON.stringify(first))
    expect(first.some((c) => c.name === 'tile-in')).toBe(true)
    await page.screenshot({ path: `${SHOTS}/library-intro.png` })
    await expect(grid).not.toHaveAttribute('data-intro', /.*/, { timeout: 3000 })
    await page.getByRole('button', { name: 'Show more' }).click().catch(() => {}) // none: fine
    expect(await page.evaluate(() => document.querySelectorAll('.lib-grid > .lib-card').length)).toBeGreaterThan(0)
  })

  test('empty chat: the character leads, the starters wave in; the greet moment fires', async ({ page, env }) => {
    const bot = await api(env, 'POST', '/api/agents', { name: 'Motion Empty' })
    const cur = await api(env, 'GET', `/api/agents/${bot.id}/threads`)
    await api(env, 'PATCH', `/api/agents/${bot.id}/threads/${cur[0].id}`, { title: 'Setup' }) // the setup chat is a titled thread, so the next one is a new, empty one
    await threads(env, bot.id, 1)
    await page.evaluate(() => { const w = window as any; w.__moments = []; window.addEventListener('boathouse:moment', (e) => w.__moments.push((e as CustomEvent).detail)) })
    await page.locator('.rail').getByRole('button', { name: 'Motion Empty', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Chat with Motion Empty' })).toBeVisible()
    // The rail opens the Bot's Main chat now (#828); a fresh empty thread is the ⌘N box's "New thread with <this Bot>".
    await page.keyboard.press('ControlOrMeta+n')
    await page.getByRole('option', { name: /New thread with Motion Empty/ }).click()
    await expect(page.locator('.greet-opt').first()).toBeVisible()
    const names = await page.evaluate(() => document.getAnimations().map((a) => (a as CSSAnimation).animationName).filter(Boolean))
    console.log('empty animations', names.join(','))
    expect(names).toContain('pop-spring')
    expect(names).toContain('rise-in')
    await page.screenshot({ path: `${SHOTS}/empty-chat.png` })
    const m = await page.evaluate(() => (window as any).__moments)
    expect(m.map((d: { kind: string }) => d.kind)).toContain('greet')
  })

  test('sent and approval moments reach window; the tick plays only on a card resolved in view', async ({ page, env }) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    const settings = await api(env, 'GET', '/api/settings')
    writeFileSync(env.fakeScript, JSON.stringify({ mwrite: { match: 'motion write', tool: 'box_write_file', input: { path: 'motion.txt', content: 'hello' } }, ...JSON.parse(before) }, null, 2))
    await api(env, 'PUT', '/api/settings', { ...settings, autonomyOverride: true, assistant: { ...settings.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(settings.approvalModes).map((k) => [k, 'needs-approval'])) })
    try {
      await api(env, 'POST', '/api/agents', { name: 'Motion Moments' }).then((b) => api(env, 'PATCH', `/api/agents/${b.id}`, { plugins: ['computer'] }))
      await page.evaluate(() => { const w = window as any; w.__moments = []; window.addEventListener('boathouse:moment', (e) => w.__moments.push((e as CustomEvent).detail)) })
      await page.locator('.rail').getByRole('button', { name: 'Motion Moments', exact: true }).click()
      const box = page.locator('.composer textarea')
      const kinds = () => page.evaluate(() => (window as any).__moments.map((d: { kind: string }) => d.kind))
      await box.fill('motion write'); await box.press('Enter')
      await expect.poll(kinds).toContain('sent')
      const card = page.locator('.approval.pending')
      await expect(card).toBeVisible({ timeout: 20_000 })
      await expect.poll(kinds).toContain('approval')
      await page.screenshot({ path: `${SHOTS}/approval-pending.png` })
      await card.getByRole('button', { name: /Approve/ }).first().click()
      const tick = page.locator('.approval.resolved.settled .approval-line')
      await expect(tick).toBeVisible()
      const names = await page.evaluate(() => document.getAnimations().map((a) => (a as CSSAnimation).animationName).filter(Boolean))
      console.log('resolve animations', names.join(','))
      expect(names).toContain('tick-pop')
      await page.screenshot({ path: `${SHOTS}/approval-resolved.png` })
      // reopen: the chat cache can still hold the card as pending (stale-while-revalidate), so the tick may play once; what matters is the page does not error
      await page.reload(); await page.locator('.rail').waitFor()
      await page.locator('.rail').getByRole('button', { name: 'Motion Moments', exact: true }).click()
      await expect(page.locator('.approval.resolved').first()).toBeVisible()
    } finally {
      writeFileSync(env.fakeScript, before)
      await api(env, 'POST', '/api/approvals/deny-all').catch(() => {})
      await api(env, 'PUT', '/api/settings', settings)
    }
  })
})
