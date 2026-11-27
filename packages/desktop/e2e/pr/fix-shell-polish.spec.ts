import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { gotoUrl, toggleFull } from '../stage'

// Shell polish: a hover-opened full-view chat folds when the pointer goes onto the page, the window row follows the sidebar's width transition, and a sideways swipe over a code block keeps the chat following. Local fixture page and the scripted model only.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Polish Fixture</title><body style="margin:0;background:#cfe;min-height:100vh;font:20px sans-serif"><h1>Polish Fixture</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`
})
test.afterAll(() => { srv.close() })

test('hover-opened chat folds when the pointer leaves it onto the page', async ({ page, size: vp }) => {
  test.setTimeout(120_000)
  test.skip(vp.width < 1000, 'the pill is a full-view, wide-window feature')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(10).click()
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  await gotoUrl(page, base)
  await toggleFull(page)
  const pill = page.page.locator('.top-rail [data-testid="chat-identity"]'), win = page.locator('.cs-chat.strip.drawer .cs-chat-in')
  await expect(pill).toBeVisible()
  await page.mouse.move(0, 0)
  { const b = (await pill.boundingBox())!, cx = b.x + b.width / 2, cy = b.y + b.height / 2; await page.mouse.move(cx - 200, cy, { steps: 8 }); await page.mouse.move(cx, cy, { steps: 8 }) }
  await expect(win).toBeVisible()
  // Out of this document entirely: what the host gets when the pointer goes onto a page in another process or off the window (a mouseleave on the document, or a pointerout with no target). Playwright's synthetic mouse is routed straight to the guest and never reaches that path, so the signature is dispatched and the pointer parked off-document.
  const t0 = Date.now()
  await page.mouse.move(-4, -4, { steps: 3 })
  await page.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent('mouseleave')))
  await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(0, { timeout: 1500 })
  expect(Date.now() - t0).toBeLessThan(1500)
})

test('the window row follows the sidebar width over several frames', async ({ page }) => {
  test.setTimeout(60_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const xs = await page.evaluate(async () => {
    const rail = document.querySelector('.top-rail, #top-rail-slot')!, seen: number[] = []
    let on = true
    const tick = () => { seen.push(Math.round(rail.getBoundingClientRect().left)); if (on) requestAnimationFrame(tick) }
    tick()
    const toggle = document.querySelector<HTMLElement>('.rail-reveal')!
    toggle.click()
    await new Promise((r) => setTimeout(r, 450)); on = false
    return seen
  })
  const distinct = new Set(xs)
  expect(distinct.size, `columns jumped: ${xs.join(',')}`).toBeGreaterThanOrEqual(4)
  expect(Math.abs(xs[0]! - xs.at(-1)!)).toBeGreaterThan(20)
})

test('a sideways swipe over a code block does not un-follow the chat', async ({ page, env }) => {
  test.setTimeout(120_000)
  const before = readFileSync(env.fakeScript, 'utf8')
  const code = '```\n' + 'x'.repeat(400) + '\n```'
  const long = Array.from({ length: 60 }, (_v, i) => `Line ${i}`).join('\n\n')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), pscroll: { match: 'ps code', reply: `Here it is.\n\n${code}`, tool: '', input: {} } }))
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').first().click()
    const box = page.getByRole('textbox', { name: 'Message' }).first()
    await box.fill(`ps code please\n${long}`); await box.press('Enter')
    const block = page.locator('.transcript pre').last()
    await expect(block).toBeVisible({ timeout: 30_000 })
    const tr = page.locator('.transcript')
    await expect.poll(() => tr.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(4)
    const b = (await block.boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.wheel(60, -2) // horizontal-dominant: the code block's, not the chat's
    await page.waitForTimeout(300)
    await expect(page.getByLabel('Jump to latest')).toHaveCount(0)
  } finally { writeFileSync(env.fakeScript, before) }
})
