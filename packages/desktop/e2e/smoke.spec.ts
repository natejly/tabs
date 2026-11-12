import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { viewerMenu } from './viewerMenu'

/**
 * Smoke test before merges (`pnpm smoke`): chat, voice, files and handoffs, one short independent test each.
 * Covered by the scripted fake model + mocked voice; the real box (container) and real model are not.
 */
type Entry = { match: string; tool: string; input: Record<string, unknown> }
/** Adds scripted replies to the fake model for one test (it re-reads the file on every call); the returned fn restores the file. */
function script(file: string, extra: Record<string, Entry>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}
const send = async (page: Page, text: string) => {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}
const botId = async (env: { url: string; token: string }, name: string) => {
  const r = await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })
  return ((await r.json()) as { id: string; name: string }[]).find((a) => a.name === name)!.id
}

test('smoke chat: a message streams a reply and both persist after reload', async ({ page, boot }) => {
  await openBot(page, 'Bot 02')
  await send(page, 'smoke hello')
  // the fake model echoes the owner's text, so it shows up twice once the reply is done
  await expect.poll(() => page.locator('.transcript').innerText().then((t) => t.split('smoke hello').length - 1), { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)
  await boot()
  await openBot(page, 'Bot 02')
  await expect(page.locator('.transcript')).toContainText('Mock reply:')
  await expect(page.locator('.transcript')).toContainText('smoke hello')
})

test('smoke voice: push-to-talk fills the composer and hands-free toggles (mocked audio)', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio = true
    const nav = navigator as Navigator & { mediaDevices: MediaDevices }
    if (!nav.mediaDevices) Object.defineProperty(nav, 'mediaDevices', { value: {}, configurable: true })
    nav.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const dest = ctx.createMediaStreamDestination()
      const osc = ctx.createOscillator()
      osc.connect(dest)
      osc.start()
      return dest.stream
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Bot 01')
  const mic = page.getByRole('button', { name: 'Hands-free voice' })
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
  await page.waitForFunction(() => !!(window as unknown as { __voice?: unknown }).__voice)
  await page.evaluate(() => (window as unknown as { __voice: { down(): void } }).__voice.down())
  await expect(page.getByRole('status', { name: 'Recording' })).toBeVisible()
  await page.evaluate(() => (window as unknown as { __voice: { up(): void } }).__voice.up())
  await expect(page.locator('.composer textarea')).toHaveValue('mocked transcript', { timeout: 20_000 })
  await page.locator('.composer textarea').fill('')
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
})

test('smoke files: open a file in the Library, edit, save, and the server has the new text', async ({ page, env }) => {
  const id = await botId(env, 'Bot 01')
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.txt', exact: true }).click()
  await expect(page.locator('.viewer-title').getByText('notes.txt')).toBeVisible()
  await viewerMenu(page, page.locator('.fullview'), 'Source')
  const editor = page.getByLabel('Edit notes.txt')
  await editor.click()
  await page.keyboard.type('SMOKE-MARKER')
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.viewer-head').getByRole('status')).toContainText('Saved')
  const h = { authorization: `Bearer ${env.token}` }
  const list = (await (await fetch(`${env.url}/api/files?agentId=${id}`, { headers: h })).json()) as { id: string; name: string }[]
  const file = list.find((f) => f.name === 'notes.txt')!
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/files/${file.id}`, { headers: h })).json()) as { text: string }).text).toContain('SMOKE-MARKER')
})

test('smoke handoffs: request_handoff shows the card, cancel and hand back both resume the turn', async ({ page, env }) => {
  const restore = script(env.fakeScript, {
    hoCancel: { match: 'smoke handoff cancel', tool: 'request_handoff', input: { reason: 'login', message: 'Sign in to the portal for me' } },
    hoBack: { match: 'smoke handoff back', tool: 'request_handoff', input: { reason: '2fa', message: 'Type the code from your phone' } },
  })
  // no box runs in the smoke server: the card polls the screen, so give it a 1x1 jpeg instead of a 409
  await page.route('**/display/screenshot', (r) => r.fulfill({ contentType: 'image/jpeg', body: Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64') }))
  try {
    const id = await botId(env, 'Bot 05')
    await openBot(page, 'Bot 05')
    const card = page.locator('.transcript').getByText('Sign in to the portal for me')
    await send(page, 'smoke handoff cancel')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Take control' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.locator('.transcript')).toContainText('Done.', { timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)

    await send(page, 'smoke handoff back')
    await expect(page.locator('.transcript').getByText('Type the code from your phone')).toBeVisible({ timeout: 20_000 })
    const r = await fetch(`${env.url}/api/agents/${id}/display/control`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: false, note: 'code entered' }) })
    expect(r.ok).toBe(true)
    await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0, { timeout: 20_000 })
    await expect(page.locator('.transcript')).toContainText('Done.')
  } finally { restore() }
})
