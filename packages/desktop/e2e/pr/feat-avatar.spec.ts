import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { openSettingsPage } from '../settingsNav'

// AVATAR_SHOTS=<dir> also saves screenshots for review.
const shot = async (loc: { screenshot(o: { path: string }): Promise<unknown> }, dir: string | undefined, name: string) => { if (dir) { mkdirSync(dir, { recursive: true }); await loc.screenshot({ path: `${dir}/${name}.png` }) } }

test.afterEach(async ({ page, env, size }) => { // the page is shared by the worker
  await env.app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
  await page.emulateMedia({ reducedMotion: null })
  await page.evaluate(() => { location.hash = ''; try { localStorage.removeItem('boathouse.avatarPresence') } catch { /* */ } })
  await page.reload()
})
// The Settings switch is gone (avatars are animated by default); the per-device key it wrote is still honoured, so the still-frame path is driven through it.
const setPref = async (page: import('@playwright/test').Page, on: boolean) => {
  await page.evaluate((v) => localStorage.setItem('boathouse.avatarPresence', v), on ? '1' : '0')
  await page.reload(); await page.locator('.rail').waitFor()
}

const railAva = (page: import('@playwright/test').Page, name: string) => page.locator(`.rail .ava-rail .crewmate[aria-label^="${name}:"]`)

test('sidebar: the per-device pref (no Settings switch) swaps the animated rail Crewmates for still ones and back; the chat has no corner avatar', async ({ page }, info) => {
  const open = async () => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 01'); await page.keyboard.press('Enter') }
  await open()
  await expect(shownChat(page).root).toBeVisible()
  await expect(page.locator('.ava-wrap')).toHaveCount(0)
  const ava = railAva(page, 'Bot 01')
  await expect(ava).toBeVisible()
  await expect(ava).toHaveAttribute('role', 'img')
  await shot(page, process.env.AVATAR_SHOTS, `chat-${info.project.name}`)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  await expect(page.locator('.set-row', { hasText: 'Animated avatar' })).toHaveCount(0) // no switch: animated by default
  await setPref(page, false)
  await expect(page.locator('.rail .ava-rail')).toHaveCount(0)
  await expect(page.locator('.rail .rail-bot .crewmate, .rail .rail-row .crewmate').first()).toBeVisible() // still: the same Crewmate, one frame

  await setPref(page, true)
  await expect(railAva(page, 'Bot 01')).toBeVisible()
})

const open = async (page: import('@playwright/test').Page, name: string) => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter'); await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible() }
const resize = async (env: { app: import('@playwright/test').ElectronApplication }, w: number, h: number) => { await env.app.evaluate(({ BrowserWindow }, [a, b]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(a!, b!) }, [w, h]) }

test('live: a pending approval shows the approval mood, the pref never touches the card, and the mood leaves approval after Not now', async ({ page, env }) => {
  await resize(env, 1280, 800)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280)
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ avatar: { match: 'avatar dangerous push', tool: 'box_shell', input: { command: 'git push --force origin main' } }, ...JSON.parse(before) }, null, 2))
  try {
    await open(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('please do the avatar dangerous push'); await box.press('Enter')
    const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
    await expect(card).toBeVisible({ timeout: 20_000 })
    const ava = railAva(page, 'Bot 11')
    await expect(ava).toHaveAttribute('aria-label', /waiting for your approval/, { timeout: 20_000 }) // the status event trails the approval card on a busy machine

    // switch off while pending: the avatar goes, the card stays and is still pending
    await setPref(page, false)
    await open(page, 'Bot 11')
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: /^Approve/ })).toBeEnabled()
    await expect(ava).toHaveCount(0)
    await setPref(page, true)
    await open(page, 'Bot 11')
    await expect(ava).toHaveAttribute('aria-label', /waiting for your approval/)

    await card.getByRole('button', { name: /^Not now/ }).click()
    await expect(card).toHaveCount(0)
    await expect(ava).not.toHaveAttribute('aria-label', /waiting for your approval/) // the fake model may answer at once, so sad is not asserted; mood.ts tests cover it
  } finally { writeFileSync(env.fakeScript, before) }
})
