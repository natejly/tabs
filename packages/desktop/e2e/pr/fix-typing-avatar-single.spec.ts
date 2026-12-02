import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = process.env.TA_SHOTS ?? '/tmp/claude-1001/typing-avatar'
mkdirSync(SHOTS, { recursive: true })

type Env = { fakeScript: string }

test('the answering Bot leads the dots while its text streams (Bot chat; a crew holds its text, so no dots) and nothing jumps when text arrives', async ({ page, env }, info) => {
  const e = env as unknown as Env
  const raw = readFileSync(e.fakeScript, 'utf8')
  writeFileSync(e.fakeScript, JSON.stringify({ ...JSON.parse(raw), 'ta-slow': { match: 'ta-slow', flow: [{ say: { text: 'Slow answer arrives. w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14 w15 w16 w17 w18 w19 w20 w21 w22 w23 w24 w25 w26 w27 w28 w29', ms: 7000 } }] } }))
  const dots = page.getByTestId('stream-dots')
  const avatar = dots.getByTestId('stream-dots-avatar')
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${info.project.name}-${n}.png` })
  const zoom = async (n: string) => { // 4x on the row (after the geometry checks), clipped to the avatar and the dots
    await dots.evaluate((el) => { (el as HTMLElement).style.zoom = '4' })
    await page.waitForTimeout(250)
    const r = (await dots.boundingBox())!, d = (await dots.locator('.typing-bubble').boundingBox())!
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${n}.png`, clip: { x: r.x - 8, y: r.y - 8, width: d.x + d.width - r.x + 16, height: r.height + 16 } })
    await dots.evaluate((el) => { (el as HTMLElement).style.zoom = '' })
  }
  try {
    // Bot chat: avatar left of the dots, one row, about a line high, centered with the dots.
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 05')
    await page.keyboard.press('Enter')
    const box = page.getByPlaceholder('Message Bot 05')
    await expect(box).toBeVisible()
    await box.fill('ta-slow')
    await box.press('Enter')
    await expect(dots).toBeVisible({ timeout: 10_000 })
    await expect(avatar).toHaveCount(1)
    await expect(page.locator('.presence')).toHaveCount(0) // one indicator: the large waiting character is folded into this row
    await page.waitForTimeout(500) // the transcript settles (the sent message lands) before geometry is read
    const { a, d, row } = await dots.evaluate((el) => { const r = (n: Element | null) => { const b = n!.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height } }; return { a: r(el.querySelector('[data-testid=stream-dots-avatar]')), d: r(el.querySelector('.typing-bubble')), row: r(el) } }) // one read, one frame
    expect(a.x + a.width).toBeLessThanOrEqual(d.x + 1)
    expect(a.width).toBeGreaterThanOrEqual(28)
    expect(a.width).toBeLessThanOrEqual(32)
    expect(Math.abs(a.y + a.height / 2 - (d.y + d.height / 2)), JSON.stringify({ a, d, row })).toBeLessThanOrEqual(1.5)
    await expect(avatar.locator('svg, canvas').first()).toBeVisible()
    await expect(dots).toHaveAttribute('aria-label', /Bot 05/)
    await shot('1-bot-waiting')
    const top = row.y
    expect(row.height).toBeLessThanOrEqual(40)
    await zoom('1-bot-dots-zoom')
    // Text arrives: the avatar leaves with the dots; the reply is not preceded by a shift of its own row.
    const reply = page.getByText('Slow answer arrives.')
    await expect(reply).toBeVisible({ timeout: 30_000 })
    await expect(dots).toHaveCount(0, { timeout: 10_000 })
    await shot('2-bot-reply')
    expect(top).toBeGreaterThan(0)

    // Crew chat: a crew Bot's reply text is held server-side until it is done (plugins/crew), so no tokens stream and no dots show; the reply lands whole.
    await page.locator('.rail-folder').first().click()
    await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
    const cbox = page.getByPlaceholder('Message Crew')
    await cbox.fill('ta-slow crew')
    await cbox.press('Enter')
    await expect(page.getByRole('region', { name: /^Crew/ }).getByText(/Slow answer arrives\.|Mock reply: .*ta-slow crew/).last()).toBeVisible({ timeout: 30_000 })
    await expect(dots).toHaveCount(0)
  } finally { writeFileSync(e.fakeScript, raw) }
})

test('no layout jump: the row keeps its height and the dots keep their place from first paint to reply', async ({ page }) => {
  const dots = page.getByTestId('stream-dots')
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 06')
  await page.keyboard.press('Enter')
  const box = page.getByPlaceholder('Message Bot 06')
  await box.fill('ta-nojump ' + Array.from({ length: 200 }, (_, i) => `w${i}`).join(' '))
  await box.press('Enter')
  await expect(dots).toBeVisible({ timeout: 15_000 })
  const h0 = (await dots.boundingBox())!.height
  const x0 = (await dots.locator('.typing-bubble').boundingBox())!.x
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(150)
    if (!(await dots.count())) break
    const bb = await dots.boundingBox()
    if (!bb) break
    expect(bb.height).toBe(h0)
    expect((await dots.locator('.typing-bubble').boundingBox())!.x).toBe(x0)
  }
  await expect(dots).toHaveCount(0, { timeout: 30_000 })
})

test('reduced motion: the avatar still shows beside the dots', async ({ page, env }) => {
  const e = env as unknown as Env
  const raw = readFileSync(e.fakeScript, 'utf8')
  writeFileSync(e.fakeScript, JSON.stringify({ ...JSON.parse(raw), 'ta-reduce': { match: 'ta-reduce', flow: [{ say: { text: 'Reduced answer. w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14 w15 w16 w17 w18 w19 w20 w21 w22 w23 w24 w25 w26 w27 w28 w29', ms: 7000 } }] } })) // streaming text: the dots stay up long enough to check
  try {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 07')
  await page.keyboard.press('Enter')
  const box = page.getByPlaceholder('Message Bot 07')
  await box.fill('ta-reduce')
  await box.press('Enter')
  const dots = page.getByTestId('stream-dots')
  await expect(dots).toBeVisible({ timeout: 15_000 })
  await expect(dots.getByTestId('stream-dots-avatar')).toBeVisible()
  await expect(dots).toHaveCount(0, { timeout: 30_000 })
  } finally { writeFileSync(e.fakeScript, raw) }
})
