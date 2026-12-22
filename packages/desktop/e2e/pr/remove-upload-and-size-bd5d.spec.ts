import { closeSync, mkdtempSync, openSync, rmSync, statSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const MB = 1024 * 1024
const BIG = 200 * MB

/** A text file of `bytes`, written a chunk at a time (never committed, never whole in memory). */
function bigFile(dir: string, name: string, bytes: number): string {
  const file = join(dir, name)
  const fd = openSync(file, 'w')
  const chunk = Buffer.alloc(MB, 'line of notes\n')
  try { for (let n = 0; n < bytes; n += MB) writeSync(fd, chunk, 0, Math.min(MB, bytes - n)) } finally { closeSync(fd) }
  return file
}

// There is no size cap on a chat attachment: a 200 MB file picked in the composer uploads whole, becomes a chip, and is sent with the message.
test('a 200 MB attachment uploads from the composer and is sent', async ({ page }) => {
  test.setTimeout(240_000)
  const dir = mkdtempSync(join(tmpdir(), 'tabs-big-upload-'))
  try {
    const file = bigFile(dir, 'big-notes.txt', BIG)
    expect(statSync(file).size).toBe(BIG)
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 01')
    await page.keyboard.press('Enter')
    const box = page.locator('.composer textarea[placeholder^="Message Bot 01"]')
    await expect(box).toBeVisible()
    const uploaded = page.waitForResponse((r) => r.url().endsWith('/api/attachments') && r.request().method() === 'POST', { timeout: 200_000 })
    await page.locator(`${SHOWN_CHAT} .composer input[type="file"]`).setInputFiles(file) // by path: the renderer streams it, nothing holds the file whole
    const res = await uploaded
    expect(res.status()).toBe(200)
    const ref = (await res.json()) as { name: string; size: number }
    expect(ref).toMatchObject({ name: 'big-notes.txt', size: BIG })
    const chip = page.locator(`${SHOWN_CHAT} .composer .attachment.doc`)
    await expect(chip).toHaveCount(1)
    await expect(chip).toHaveAttribute('aria-busy', 'false')
    await expect(chip).not.toHaveClass(/failed/)
    await expect(page.locator(`${SHOWN_CHAT} .composer`)).not.toContainText(/too large|limit/i)
    await box.fill('here is the big one')
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
    await box.press('Enter')
    const card = page.locator(`${SHOWN_CHAT} .transcript .doc-card`)
    await expect(card).toHaveCount(1, { timeout: 30_000 })
    await expect(card).toContainText('big-notes.txt')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// A file that crosses from the renderer to the main process in one message (a recording, Save as, Open in default app) used to stop at 50 to 110 MiB.
// 200 MiB goes through the recording save, which is the same kind of message.
test('200 MiB crosses the renderer-to-main bridge in one message and is saved', async ({ page }) => {
  test.setTimeout(120_000)
  const path = await page.evaluate(async (n) => {
    const d = (window as unknown as { desktop: { web: { recSave(b: Uint8Array, ext: string, keepDays: number): Promise<string | null> } } }).desktop
    const bytes = new Uint8Array(n)
    bytes.set([0x1a, 0x45, 0xdf, 0xa3]) // a WebM header, then zeros
    return d.web.recSave(bytes, 'webm', 30)
  }, BIG)
  expect(path, 'the recording was refused').toBeTruthy()
  try { expect(statSync(path!).size).toBe(BIG) } finally { rmSync(path!, { force: true }) }
})
