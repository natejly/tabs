import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'
import { openSettingsPage } from '../settingsNav'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
type Env = { url: string; token: string; fakeScript: string }
const call = (env: Env, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })
/** Adds scripted replies for one test (the fake model re-reads the file on every call); returns the restore. */
function script(file: string, extra: Record<string, { match: string; tool: string; input: Record<string, unknown> }>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
}
const focusIn = (page: Page, sel: string) => page.evaluate((s) => !!document.activeElement?.closest(s), sel)
/** Blur whatever has focus, then focus the (empty) composer. */
const focusComposer = async (page: Page) => { await composer(page).click(); await composer(page).fill('') }

test.describe('approval card', () => {
  let modes: any
  // Set after the page is up: a settings change before the app loads left it without a rail.
  const askEverything = async (env: Env) => {
    const s = await call(env, 'GET', '/api/settings')
    modes = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }
    await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  }
  test.afterEach(async ({ env }) => { if (modes) await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...modes }); modes = undefined })

  test('plain-English intent above the raw command; Allow for this chat is offered for a file write but not rm or git push', async ({ page, env }) => {
    const restore = script(env.fakeScript, {
      safe: { match: 'qa1028 safe write', tool: 'box_write_file', input: { path: 'qa1028.txt', content: 'hello' } },
      rm: { match: 'qa1028 risky rm', tool: 'box_shell', input: { command: 'rm -rf /tmp/qa1028' } },
      push: { match: 'qa1028 risky push', tool: 'box_shell', input: { command: 'git push origin main' } },
    })
    try {
      await askEverything(env)
      await openBot(page, 'Bot 05')
      await send(page, 'qa1028 safe write')
      const card = page.locator('.approval.pending')
      await expect(card).toBeVisible({ timeout: 20_000 })
      const intent = card.locator('.approval-intent'), raw = card.locator('pre.approval-detail, .pres') // tools with a presentation show it (not the bare pre) under the intent
      await expect(intent).toContainText(/\S/)
      await expect(raw).toContainText('qa1028.txt')
      expect((await intent.boundingBox())!.y).toBeLessThan((await raw.boundingBox())!.y)
      await expect(card.getByRole('button', { name: 'Allow for this chat' })).toBeVisible()
      await expect(card.locator('.approval-hint', { hasText: 'Remembers' })).toBeVisible() // other hints can show too (the sealed rig has no Auto classifier: "Auto check unavailable")
      await card.getByRole('button', { name: /^Not now/ }).click()
      await expect(card).toHaveCount(0)
      // box_shell never offers it today (its tool def carries `vault`, which loop.ts excludes from chat rules): see the report.
      for (const m of ['qa1028 risky rm', 'qa1028 risky push']) {
        await send(page, m)
        await expect(card).toBeVisible({ timeout: 20_000 })
        await expect(card.getByRole('button', { name: /^Approve/ })).toBeVisible()
        await expect(card.getByRole('button', { name: 'Allow for this chat' })).toHaveCount(0)
        await expect(card.locator('.approval-hint', { hasText: 'Remembers' })).toHaveCount(0)
        await card.getByRole('button', { name: /^Not now/ }).click()
        await expect(card).toHaveCount(0)
      }
    } finally { restore() }
  })

  test('Allow for this chat adds a chip, skips the repeat, and the chip revokes it', async ({ page, env }) => {
    const restore = script(env.fakeScript, { safe: { match: 'qa1028 chip write', tool: 'box_write_file', input: { path: 'qa1028.txt', content: 'hello' } } })
    // The test counts 'Done.' replies, so it needs a Bot with no history: Bot 06 also hosts fix-routine-no-reask's report.
    const made = await call(env, 'POST', '/api/agents', { name: 'Chip Bot' })
    const bot = made.id as string
    await call(env, 'PATCH', `/api/agents/${bot}`, { plugins: [...new Set([...(made.plugins ?? []), 'computer'])] }) // a new Bot has no computer since #637; the scripted box_write_file needs it
    try {
      await askEverything(env)
      await openBot(page, 'Chip Bot')
      await send(page, 'qa1028 chip write')
      const card = page.locator('.approval.pending')
      await expect(card).toBeVisible({ timeout: 20_000 })
      await card.getByRole('button', { name: 'Allow for this chat' }).click()
      const chip = page.locator('.chat-rules .chip')
      await expect(chip).toHaveCount(1)
      const done = page.locator('.assistant .md', { hasText: 'Done.' })
      await expect(done).toHaveCount(1, { timeout: 20_000 })
      await send(page, 'qa1028 chip write')
      await expect(done).toHaveCount(2, { timeout: 20_000 }) // the repeat ran without asking
      await expect(card).toHaveCount(0)
      await chip.click()
      await expect(page.locator('.chat-rules .chip')).toHaveCount(0)
      await send(page, 'qa1028 chip write')
      await expect(card).toBeVisible({ timeout: 20_000 }) // revoked: asks again
      await card.getByRole('button', { name: /^Not now/ }).click()
    } finally { restore(); await call(env, 'DELETE', `/api/agents/${bot}`).catch(() => {}) }
  })
})

test('region arrows: empty composer Left goes to the rail, Right back; typed text keeps the arrows', async ({ page }) => {
  await openBot(page, 'Bot 01')
  await focusComposer(page)
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => focusIn(page, '.rail')).toBe(true)
  await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute('data-nav-item'))).toBe(true)
  await page.keyboard.press('ArrowRight')
  await expect(composer(page)).toBeFocused()
  await page.keyboard.type('hi')
  await page.keyboard.press('ArrowLeft')
  await expect(composer(page)).toBeFocused()
  await expect.poll(() => composer(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(1)
  await composer(page).fill('')
})

test('Option+Up/Down steps through messages from an empty composer only', async ({ page, env }) => {
  await openBot(page, 'Bot 02')
  for (const t of ['nav one', 'nav two']) { // long echoes so the transcript overflows (the keys need a scroller)
    await send(page, `${t}\n${'filler line\n\n'.repeat(30)}`)
    await expect(page.locator('.assistant .md', { hasText: t }).last()).toBeVisible({ timeout: 20_000 })
  }
  await focusComposer(page)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('.msg-flash')).toHaveCount(1)
  await page.waitForTimeout(1300) // let the flash end
  await expect(page.locator('.msg-flash')).toHaveCount(0)
  await composer(page).click()
  await page.keyboard.type('x')
  await page.keyboard.press('Alt+ArrowUp')
  await page.waitForTimeout(150)
  await expect(page.locator('.msg-flash')).toHaveCount(0)
  await composer(page).fill('')
  void env
})

test('split tiles: Mod+Right moves the focused tile and no ring glow is drawn', async ({ page }) => {
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  const area = page.locator('.chat-area')
  await expect(area).toBeVisible()
  const b = (await area.boundingBox())!
  const src = await page.locator('.rail-tile[aria-label="Bot 02"]').elementHandle()
  await page.evaluate(([el, x, y]) => {
    const dt = new DataTransfer()
    const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
    fire(el as Element, 'dragstart')
    const over = document.elementFromPoint(x as number, y as number)!
    fire(over, 'dragenter'); fire(over, 'dragover'); fire(over, 'drop'); fire(el as Element, 'dragend')
  }, [src, b.x + b.width - 12, b.y + b.height / 2] as const)
  await expect(page.locator('.tile')).toHaveCount(2)
  const tiles = page.locator('.tile[data-bot]')
  const first = tiles.first(), second = tiles.nth(1)
  await first.getByRole('textbox', { name: 'Message' }).click()
  await expect(first).toHaveClass(/\bfocused\b/)
  await page.keyboard.press(`${MOD}+ArrowRight`)
  await expect(second).toHaveClass(/\bfocused\b/)
  await expect(first).not.toHaveClass(/\bfocused\b/)
  expect(await second.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
  // Focus is quiet: no ring, glow or shadow on any pane; the focused header is full strength, the others muted.
  const shadow = (l: typeof second) => l.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(await shadow(second)).toBe('none')
  expect(await shadow(first)).toBe('none')
  expect(await second.locator('.chat-head').evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  expect(Number(await first.locator('.chat-head').evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1)
  await second.getByRole('button', { name: /^Close / }).click()
  await expect(page.locator('.tile')).toHaveCount(0)
})

test.describe('dictation (mocked audio)', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => { (window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio = true })
    await openBot(page, 'Bot 03')
    await composer(page).fill('keep me')
  })
  test.afterEach(async ({ page }) => {
    await page.keyboard.press('Escape') // end any recording left behind
    await page.evaluate(() => { delete (window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio })
  })
  const bar = (page: Page) => page.locator('.ptt-bar[aria-label="Recording"]')

  test('Mod+D shows the bar, Esc cancels and keeps the text', async ({ page }) => {
    await composer(page).click()
    await page.keyboard.press(`${MOD}+d`)
    await expect(bar(page)).toContainText('Esc to cancel')
    await page.keyboard.press('Escape')
    await expect(bar(page)).toHaveCount(0)
    await expect(composer(page)).toHaveValue('keep me')
  })

  test('the bar shows only in the recording Bot\'s composer, and Esc still ends it after focus left the composer', async ({ page }) => {
    await composer(page).fill('')
    await composer(page).click()
    await page.keyboard.press(`${MOD}+d`)
    await expect(bar(page)).toHaveCount(1)
    await page.keyboard.press('ArrowLeft') // empty composer: focus moves to the rail while recording
    await expect.poll(() => focusIn(page, '.rail')).toBe(true)
    await expect(bar(page)).toHaveCount(1)
    await page.keyboard.press('Escape') // window-level handler: the mic must not stay open
    await expect(bar(page)).toHaveCount(0)
  })
})

test.describe('bubble colors', () => {
  test('owner bubble text is readable on its fill; bot reply text reads on its paper', async ({ page }) => {
    await openBot(page, 'Bot 04')
    await send(page, 'tint check')
    // The owner bubble is a neutral raised bubble now (no Bot tint): readable text on a visible fill.
    const bubble = page.locator('.bubble.user').last()
    await expect(bubble).toBeVisible({ timeout: 20_000 })
    const { bg, fg } = await bubble.evaluate((el) => { const c = getComputedStyle(el); return { bg: c.backgroundColor, fg: c.color } })
    expect(bg).not.toBe('rgba(0, 0, 0, 0)')
    const ratio = (a: string, b: string) => {
      const lum = (c: string) => { const [r, g, bl] = c.match(/[\d.]+/g)!.map(Number).map((v) => { const x = v! / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl! }
      return (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    }
    expect(ratio(fg, bg), 'owner bubble text contrast on its own fill').toBeGreaterThan(7)
    const reply = page.locator('.assistant .md', { hasText: 'tint check' }).last()
    await expect(reply).toBeVisible({ timeout: 20_000 })
    // Replies sit on white paper in both themes (md white paper), so in dark the text is not --text: it must read against the paper it is on.
    const [fgL, bgL] = await reply.evaluate((el) => {
      const lum = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.map(Number).map((v) => { const x = v! / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
      let bg = el as Element | null
      while (bg && /rgba\(.*, 0\)$|transparent/.test(getComputedStyle(bg).backgroundColor)) bg = bg.parentElement
      return [lum(getComputedStyle(el).color), lum(bg ? getComputedStyle(bg).backgroundColor : 'rgb(255, 255, 255)')]
    })
    expect((Math.max(fgL!, bgL!) + 0.05) / (Math.min(fgL!, bgL!) + 0.05), 'reply text contrast on its own background').toBeGreaterThan(7)
  })
})

test.describe('appearance', () => {
  test('accent swatch sets --accent and saves; switching theme sets data-theme-id', async ({ page, env }) => {
    const before = await call(env, 'GET', '/api/settings')
    try {
      await openSettingsPage(page, 'General') // Theme and Accent sit under Look and feel
      const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))
      const a0 = await accent()
      await page.getByRole('radio', { name: 'green', exact: true }).click()
      await expect.poll(accent).not.toBe(a0)
      await expect.poll(async () => (await call(env, 'GET', '/api/settings')).accent).toBe('green')
      await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: /Nord/ }).click()
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.themeId)).toBe('nord')
    } finally { await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), theme: before.theme, accent: before.accent }) }
  })
})

test('a new Bot has Your Chrome on by default; the extension pairing refuses a request with no Origin', async ({ env }) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Chrome default' })
  const got = ((await call(env, 'GET', '/api/agents')) as { id: string; plugins?: string[] }[]).find((a) => a.id === bot.id)!
  expect(got.plugins).toContain('chromectl')
  const r = await fetch(`${env.url}/api/chromectl/pair`, { method: 'POST' })
  expect([401, 403]).toContain(r.status)
})

test('embed resize: drag the grip left, then right, ends at start minus the net drag (not full width)', async ({ page, env }) => {
  const bot = ((await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
  await call(env, 'POST', '/api/files', { agentId: bot, name: 'qa1028.html', text: '<p>embedded</p>' })
  await call(env, 'POST', '/api/files', { agentId: bot, name: 'qa1028.md', text: '![[qa1028.html]]' })
  await openLibraryFile(page, 'Bot 01', 'qa1028.md')
  const embed = page.locator('.resizable-embed').first()
  const grip = embed.getByRole('separator', { name: 'Resize canvas' })
  await expect(grip).toBeVisible()
  const w0 = (await embed.boundingBox())!.width
  const g = (await grip.boundingBox())!
  const x = g.x + g.width / 2, y = g.y + g.height / 2
  await page.mouse.move(x, y); await page.mouse.down()
  // Moves are dispatched in-page: Chromium frame-aligns real pointermoves, which never arrive in the inactive e2e window.
  const moveTo = (dx: number) => grip.evaluate((el, [cx, cy]) => el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx!, clientY: cy!, pointerId: 1 })), [x + dx, y])
  await moveTo(-150)
  await moveTo(-90) // back right by 60 while still holding
  await page.mouse.up()
  await expect.poll(async () => Math.round((await embed.boundingBox())!.width)).toBeLessThan(w0 - 80)
  const w1 = (await embed.boundingBox())!.width
  expect(Math.abs(w1 - (w0 - 90))).toBeLessThan(4)
  await grip.dblclick()
})
