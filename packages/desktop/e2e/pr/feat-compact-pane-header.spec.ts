import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// Compact pane identity (no header bar), compact "Browser tab attached" chip with its popover, and site icons on Browser tabs. Local fixture page only: never the internet.
const SHOTS = process.env.SHOTS_DIR ?? '/Users/natejly/Desktop/personal-agent/qa-shots/compact-ui'
// a 16x16 solid-orange PNG
const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGP4XyVFEmIY1TCqYfhqAAAkRpMQyI7TPAAAAABJRU5ErkJggg==', 'base64')

test('compact pane identity, compact page chip with options popover, site icon on the tab', async ({ page }, ti) => {
  const srv = http.createServer((req, res) => {
    if (req.url === '/fav.png') { res.setHeader('content-type', 'image/png'); return void res.end(ICON) }
    res.setHeader('content-type', 'text/html')
    res.end('<title>Icon Fixture</title><link rel="icon" href="/fav.png"><h1>Icon Fixture</h1><p>some page text for the chip</p>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  const url = `http://127.0.0.1:${port}/`
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: join(SHOTS, `${ti.project.name}-${n}.png`) })
  try {
    await page.locator('.rail').waitFor()

    // 1. A Bot's chat has no header bar: ~28px identity centred on the pane, no status word, nothing full width, the transcript starts right below.
    await expect(page.getByTestId('chat-identity')).toBeVisible()
    const solo = await page.evaluate(() => {
      const id = document.querySelector('[data-testid="chat-identity"]')!.getBoundingClientRect()
      const bar = document.querySelector('.chat-bar')!, b = bar.getBoundingClientRect(), cs = getComputedStyle(bar)
      const chat = document.querySelector('.chat')!.getBoundingClientRect()
      const tr = document.querySelector('.transcript')!
      return { idH: id.height, idMid: id.left + id.width / 2 - chat.left, chatMid: chat.width / 2, status: document.querySelector('.chat-id-status') !== null, idTop: id.top - chat.top, barH: b.height, border: cs.borderBottomWidth, pad: parseFloat(getComputedStyle(tr).paddingTop), sbw: getComputedStyle(tr).scrollbarWidth }
    })
    expect(solo.idH).toBeGreaterThanOrEqual(24); expect(solo.idH).toBeLessThanOrEqual(32)
    expect(solo.barH, 'no header bar').toBeLessThanOrEqual(1)
    expect(solo.border).toBe('0px')
    expect(Math.abs(solo.idMid - solo.chatMid), 'identity centred on the pane').toBeLessThanOrEqual(2)
    expect(solo.status, 'no grey status word').toBe(false)
    expect(solo.idTop + solo.idH).toBeLessThanOrEqual(40)
    expect(solo.pad, 'transcript starts right below the identity').toBeLessThanOrEqual(52)
    expect(solo.sbw, 'scrollbars hidden').toBe('none')
    await page.locator('.chat').hover()
    await expect(page.locator('.chat-float')).toHaveCSS('opacity', '1')
    await page.mouse.move(2, 2)
    await shot('1-solo')

    // 2. A Browser page: its own icon (fetched by main, shown as a data: image), not the globe.
    await page.keyboard.press('ControlOrMeta+t')
    await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /^New browser page/ }).click()
    const addr = page.getByLabel('Address')
    await addr.fill(url)
    await addr.press('Enter')
    await expect(page.locator('.sw-btn').first()).toContainText('Icon Fixture')
    await page.locator('.sw-btn').first().click() // the switcher rows carry the page's icon
    const tabIcon = page.locator('.sw-menu .sw-row img.favicon').first()
    await expect(tabIcon).toHaveCount(1, { timeout: 15_000 })
    expect(await tabIcon.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
    await expect.poll(() => tabIcon.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(16) // it decoded: the CSP let the data: image through
    await page.keyboard.press('Escape')

    // 3. Ask the Bot: the chat opens beside the page with a compact chip; the text option lives in a popover.
    await page.getByRole('button', { name: /^Ask / }).click()
    const chip = page.locator('.page-chip')
    await expect(chip).toContainText('Browser tab attached')
    await expect(chip).toContainText(`127.0.0.1:${port}`)
    await expect(chip).not.toContainText('Include page text')
    await expect(chip.locator('img.favicon')).toHaveCount(1)
    expect((await chip.boundingBox())!.height).toBeLessThanOrEqual(32)
    const split = await page.evaluate(() => {
      const head = document.querySelector('.chat-head'), id = document.querySelector('.chat-head [data-testid="chat-identity"]')
      return { headH: head ? head.getBoundingClientRect().height : -1, idH: id ? id.getBoundingClientRect().height : -1 }
    })
    expect(split.headH, 'a tile has no header bar either').toBeLessThanOrEqual(1)
    expect(split.idH).toBeLessThanOrEqual(32)
    await shot('2-chip')
    await chip.locator('.page-chip-main').click()
    const pop = page.getByRole('dialog', { name: 'Attached page' })
    await expect(pop).toBeVisible()
    await expect(pop.getByRole('checkbox', { name: /Include page text/ })).toBeChecked() // default on
    await expect(pop).toContainText('Icon Fixture')
    await expect(pop).toContainText('characters')
    await shot('3-popover')
    await page.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)

    // 4. Send: the bubble carries the same compact chip.
    await page.getByRole('textbox', { name: 'Message' }).fill('what is this page?')
    await page.keyboard.press('Enter')
    await expect(chip.last()).toBeVisible()
    await expect(page.locator('.bubble.user .page-chip').last()).toContainText('Browser tab attached')
    await shot('4-sent')
  } finally { srv.close() }
})
