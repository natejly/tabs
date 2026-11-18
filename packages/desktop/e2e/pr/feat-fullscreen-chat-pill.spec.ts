import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { gotoUrl } from '../stage'

// Full layout: the chat is a pill at the bottom-centre of the Stage; it opens the real chat as a floating window. Local fixture page and the scripted model only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/split-headers-pill-outside'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Pill Fixture</title><body style="margin:0;background:#cfe;min-height:100vh;font:20px sans-serif"><h1>Pill Fixture</h1><button style="position:fixed;bottom:8px;left:50%">page control</button>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`
})
test.afterAll(() => { srv.close() })

test('full layout: pill centred at the bottom, real chat in a floating window, Esc collapses, leaving full returns the chat', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${n}.png` })
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), fphold: { match: 'fp hold', reply: 'held reply', tool: '', input: {}, holdMs: 30000 }, fppush: { match: 'fp dangerous push', tool: 'box_shell', input: { command: 'git push --force origin main' } } }))
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').nth(10).click()
    await page.keyboard.press(`${MOD}+t`)
    { const f = page.getByPlaceholder(/^Search or type an address/); await f.fill('about:blank'); await f.press('Enter') }
    await gotoUrl(page, base)
    await expect(page.locator('.bs-tab', { hasText: 'Pill Fixture' })).toBeVisible()
    await page.getByTestId('fullscreen').click()
    const pill = page.getByTestId('full-pill')
    if (vp.width < 1000) { await expect(pill).toHaveCount(0); return } // a narrow window: the Stage already has the window, the Bot pill in the rail is the way back
    await expect(pill).toBeVisible()
    const stage = (await page.locator('aside.stage').boundingBox())!
    const pb = (await pill.boundingBox())!
    expect(Math.abs(pb.x + pb.width / 2 - (stage.x + stage.width / 2))).toBeLessThan(2)
    expect(stage.y + stage.height - (pb.y + pb.height)).toBeGreaterThan(8)
    await shot('pill-idle')

    // a working run: avatar, name and the shimmering line
    const webview = page.locator('webview:visible').first()
    const wv0 = await webview.boundingBox()
    await page.evaluate(() => { (window as unknown as { __q: number }).__q = 1 })
    const id = (await page.locator('.rail .rail-bot').nth(10).getAttribute('data-id'))!
    const call = (p: string, body: unknown) => fetch(env.url + p, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await call('/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'fp hold please' })
    await expect(pill.locator('.crewmate')).toBeVisible()
    await expect(pill.locator('.fp-line.shimmer')).toBeVisible({ timeout: 20_000 })
    await shot('pill-working')

    // click: the real chat, composer focused
    await pill.click()
    const win = page.locator('.cs-chat.strip.drawer .cs-chat-in')
    await expect(win).toBeVisible()
    await expect(win.locator('.msg, .bubble').filter({ hasText: 'fp hold please' }).first()).toBeVisible()
    await expect(win.locator('.activity-line, .status-wrap').first()).toBeVisible({ timeout: 20_000 })
    const area = win.getByRole('textbox', { name: 'Message' })
    await expect(area).toBeFocused({ timeout: 5000 })
    expect(await webview.boundingBox()).toEqual(wv0) // the page is not resized by the window
    await shot('expanded')

    // an approval raised while expanded is the real card; then collapse and see the badge
    await area.fill('fp dangerous push'); await area.press('Enter')
    await expect(win.locator('.approval.pending')).toBeVisible({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await expect(pill.getByTestId('full-pill-count')).toHaveText('1')
    await shot('pill-approval')
    await pill.click()
    await win.locator('.approval.pending').getByRole('button', { name: /^Not now/ }).click()
    await expect(win.locator('.approval.pending')).toHaveCount(0)
    await page.keyboard.press(`${MOD}+j`) // ⌘J toggles too
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    expect(await webview.boundingBox()).toEqual(wv0)

    // a press outside the window folds it to the pill; a press inside (or on its menu) does not
    await pill.click()
    await expect(win).toBeVisible()
    await expect(area).toBeFocused() // the morph has ended
    await win.locator('.bub-user').filter({ hasText: 'fp hold please' }).first().click({ force: true })
    await area.click()
    await expect(win).toBeVisible()
    await win.locator('.mp-trigger').click() // a portaled popover belongs to the window: pressing in it keeps it open
    const pop = page.locator('[role="menu"], [role="listbox"], [role="dialog"]').first()
    await expect(pop).toBeVisible()
    await pop.click({ position: { x: 4, y: 4 } })
    await expect(win).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)
    await expect(win).toBeVisible()
    await page.mouse.click(wv0!.x + 40, wv0!.y + 40) // on the page itself (a webview swallows the press)
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await expect(pill).toBeVisible()
    await shot('pill-after-outside-click')
    await pill.click()
    await expect(win).toBeVisible()
    await page.locator('.top-rail').click({ position: { x: 4, y: 4 } }) // and on the host chrome
    await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)
    await page.keyboard.press(`${MOD}+j`); await expect(win).toBeVisible()
    await page.keyboard.press('Escape'); await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0)

    // hover opens it with the caret in the composer (typing needs no click); hover-and-leave untouched folds it; touched stays
    const drawer = page.locator('.cs-chat.strip.drawer')
    await page.waitForTimeout(250) // the pill is armed once it has settled with the pointer elsewhere
    const pb2 = (await pill.boundingBox())!
    await page.mouse.move(pb2.x + pb2.width / 2, pb2.y + pb2.height / 2)
    await win.waitFor()
    await expect(area).toBeFocused({ timeout: 300 }) // the morph ends (about 220ms) and the caret is in the composer: open within 300ms of appearing
    expect(await win.evaluate((el) => getComputedStyle(el).clipPath)).toBe('none') // nothing left clipping its shadow
    expect(await pill.evaluate((el) => Math.max(...getComputedStyle(el).transitionDuration.split(',').map((d) => parseFloat(d)))) * 1000).toBeLessThanOrEqual(250)
    expect(await area.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none') // the composer shows focus by its border, no rectangle on the field
    await page.keyboard.type('typed without a click')
    await expect(area).toHaveValue(/typed without a click/)
    await shot('hover-open')
    await page.mouse.move(wv0!.x + 40, wv0!.y + 200) // leave the window (over the page: no press, so no outside-click)
    await page.waitForTimeout(1500)
    await expect(win).toBeVisible() // typed: only outside press, Esc or ⌘J close it
    await page.keyboard.press('Escape'); await expect(drawer).toHaveCount(0)
    await page.waitForTimeout(600)
    await page.mouse.move(40, 20) // host chrome first
    await page.mouse.move(pb2.x + pb2.width / 2, pb2.y + pb2.height / 2, { steps: 4 })
    await expect(win).toBeVisible()
    await page.mouse.move(40, 20) // off the window onto host chrome
    await expect(drawer).toHaveCount(0, { timeout: 4000 }) // untouched hover-open folds after the pointer leaves
    await page.mouse.move(pb2.x + pb2.width / 2, pb2.y + 4); await page.mouse.move(40, 20) // a pass over the pill shorter than the intent delay opens nothing
    await page.waitForTimeout(500)
    await expect(drawer).toHaveCount(0)

    // leaving full: the normal side-by-side chat, no pill
    await page.getByTestId('fullscreen').click()
    await expect(pill).toHaveCount(0)
    await expect(page.locator('.cs-chat:not(.strip)')).toBeVisible()
    await expect(page.locator('.cs-chat').getByText('fp dangerous push').first()).toBeVisible()
  } finally { writeFileSync(env.fakeScript, before) }
})
