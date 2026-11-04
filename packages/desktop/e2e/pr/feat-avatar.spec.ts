import { expect, test } from '../fixtures'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const MOODS = ['idle', 'listening', 'thinking', 'speaking', 'working', 'error', 'celebrating', 'surprised', 'sad', 'sleeping', 'approval']
// AVATAR_SHOTS=<dir> also saves screenshots for review.
const shot = async (loc: { screenshot(o: { path: string }): Promise<unknown> }, dir: string | undefined, name: string) => { if (dir) { mkdirSync(dir, { recursive: true }); await loc.screenshot({ path: `${dir}/${name}.png` }) } }

async function gallery(page: import('@playwright/test').Page) {
  await page.evaluate(() => { location.hash = '#rowers' })
  await page.reload()
  await expect(page.locator('.ava-gallery .ava').first()).toBeVisible()
}
test.afterEach(async ({ page, env, size }) => { // the page is shared by the worker
  await env.app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
  await page.emulateMedia({ reducedMotion: null })
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})

test('gallery renders all 11 moods with a label and a face', async ({ page }, info) => {
  await gallery(page)
  const els = page.locator('.ava-gallery .ava[data-mood]')
  expect(await els.count()).toBe(MOODS.length + 2) // + the hat and photo variants
  expect(await els.evaluateAll((a) => a.map((e) => e.getAttribute('data-mood')))).toEqual(expect.arrayContaining(MOODS))
  for (const m of MOODS) await expect(page.locator(`.ava-gallery .ava[data-mood="${m}"]`).first()).toHaveAttribute('aria-label', /: .+/)
  await shot(page.locator('.ava-gallery'), process.env.AVATAR_SHOTS, `gallery-${info.project.name}`)
})

test('reduced motion: nothing under .ava is animating, and every mood still shows its marks', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await gallery(page)
  const running = await page.evaluate(() => [...document.querySelectorAll('.ava')].flatMap((e) => e.getAnimations({ subtree: true })).filter((a) => a.playState === 'running').length)
  expect(running).toBe(0)
  for (const m of ['sleeping', 'celebrating']) { // elements that start hidden in their keyframes
    const op = await page.locator(`.ava-gallery .ava[data-mood="${m}"] .zz, .ava-gallery .ava[data-mood="${m}"] .conf`).first().evaluate((e) => getComputedStyle(e).opacity)
    expect(op).toBe('1')
  }
  await shot(page.locator('.ava-gallery'), process.env.AVATAR_SHOTS, `gallery-reduced-${info.project.name}`)
})

test('chat: the avatar sits clear of the toggle and composer, and the Settings switch hides and restores it', async ({ page, env }, info) => {
  await env.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(1280, 800) })
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280)
  const open = async () => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 01'); await page.keyboard.press('Enter') }
  await open()
  const ava = page.locator('.chat .ava-wrap .ava')
  await expect(ava).toBeVisible()
  await expect(ava).toHaveAttribute('role', 'img')
  const a = (await ava.boundingBox())!, t = (await page.locator('.chat-float').boundingBox())!, c = (await page.locator('.composer').boundingBox())!
  expect(a.y, 'below the side-panel toggle').toBeGreaterThanOrEqual(t.y + t.height)
  expect(a.y + a.height, 'above the composer').toBeLessThanOrEqual(c.y)
  expect(a.x + a.width).toBeLessThanOrEqual(1280)
  await shot(page, process.env.AVATAR_SHOTS, `chat-${info.project.name}`)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
  const sw = page.locator('.set-row', { hasText: 'Animated avatar' }).getByRole('switch')
  await expect(sw).toBeChecked() // default on
  await sw.click()
  await expect(sw).not.toBeChecked()
  await open()
  await expect(page.locator('.chat')).toBeVisible()
  await expect(ava).toHaveCount(0)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
  await page.locator('.set-row', { hasText: 'Animated avatar' }).getByRole('switch').click()
  await open()
  await expect(ava).toBeVisible()
})

test('photo avatar: no face is drawn, but the approval mark and ring still render', async ({ page }) => {
  await gallery(page)
  const ph = page.locator('.ava-gallery .ava').last()
  await expect(ph.locator('image')).toHaveCount(1)
  await expect(ph.locator('.fc, .eyes')).toHaveCount(0)
  await expect(ph.locator('.flag')).toHaveCount(1)
  await expect(ph.locator('.ring')).toHaveCount(1)
})

const open = async (page: import('@playwright/test').Page, name: string) => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter'); await expect(page.locator('.composer')).toBeVisible() }
const resize = async (env: { app: import('@playwright/test').ElectronApplication }, w: number, h: number) => { await env.app.evaluate(({ BrowserWindow }, [a, b]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(a!, b!) }, [w, h]) }

test('hidden when the chat is narrower than 1000px', async ({ page, env }) => {
  await resize(env, 1280, 800)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280)
  await open(page, 'Bot 02')
  await expect(page.locator('.chat .ava-wrap .ava')).toBeVisible()
  await resize(env, 900, 700)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(900)
  await expect(page.locator('.chat .ava-wrap .ava')).toBeHidden()
})

// A real split tile needs a native drag replay; the tile rule is keyed on the header a tile adds, so the test adds that element to the chat.
test('hidden in a split tile (the chat gains a .chat-head)', async ({ page, env }) => {
  await resize(env, 1280, 800)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280)
  await open(page, 'Bot 02')
  await expect(page.locator('.chat .ava-wrap .ava')).toBeVisible()
  await page.evaluate(() => { const h = document.createElement('header'); h.className = 'chat-head'; document.querySelector('.chat')!.prepend(h) })
  await expect(page.locator('.chat .ava-wrap .ava')).toBeHidden()
})

test('live: a pending approval shows the approval mood, the switch never touches the card, and the mood leaves approval after Deny', async ({ page, env }) => {
  await resize(env, 1280, 800)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280)
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ avatar: { match: 'avatar dangerous push', tool: 'box_shell', input: { command: 'git push --force origin main' } }, ...JSON.parse(before) }, null, 2))
  try {
    await open(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('please do the avatar dangerous push'); await box.press('Enter')
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 20_000 })
    const ava = page.locator('.chat .ava-wrap .ava')
    await expect(ava).toHaveAttribute('data-mood', 'approval')
    await expect(ava).toHaveAttribute('aria-label', /waiting for your approval/)

    // switch off while pending: the avatar goes, the card stays and is still pending
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
    await page.locator('.set-row', { hasText: 'Animated avatar' }).getByRole('switch').click()
    await open(page, 'Bot 11')
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: /^Approve/ })).toBeEnabled()
    await expect(ava).toHaveCount(0)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
    await page.locator('.set-row', { hasText: 'Animated avatar' }).getByRole('switch').click()
    await open(page, 'Bot 11')
    await expect(ava).toHaveAttribute('data-mood', 'approval')

    await card.getByRole('button', { name: /^Deny/ }).click()
    await expect(card).toHaveCount(0)
    await expect(ava).not.toHaveAttribute('data-mood', 'approval') // the fake model may answer at once, so sad is not asserted; mood.ts tests cover it
  } finally { writeFileSync(env.fakeScript, before) }
})
