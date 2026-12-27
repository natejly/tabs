import { chmodSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { showChat } from '../stage'

// A recording attached to a chat: the message goes out while the local speech to text (a scripted stand-in for whisper-cli and ffmpeg) works,
// and the viewer shows the transcript, how far it got, and what to do when there is none.
const DIR = mkdtempSync(join(tmpdir(), 'audio-e2e-')), GO = join(DIR, 'go'), MODEL = join(DIR, 'model.bin')
const FAKE = join(dirname(fileURLToPath(import.meta.url)), '../../../server/src/plugins/transcription/fakewhisper.sh')
copyFileSync(FAKE, join(DIR, 'ffmpeg')); chmodSync(join(DIR, 'ffmpeg'), 0o755)
Object.assign(process.env, { BOATHOUSE_WHISPER_CLI: FAKE, FAKE_WHISPER_GO: GO, PATH: `${DIR}${delimiter}${process.env.PATH}` })
{ const b = Buffer.alloc(1_000_001); b.writeUInt32LE(0x67676d6c, 0); writeFileSync(MODEL, b) } // looks like a whisper.cpp model file

test.use({ loopback: false }) // its own worker, so the server is started with the environment above
test.describe.configure({ mode: 'serial' })
process.once('exit', () => rmSync(DIR, { recursive: true, force: true })) // not afterAll: the runner's own process loads this file too

/** Two seconds of a quiet tone the player can play, then the word the stand-in acts on. */
const wav = (says: string) => {
  const n = 32_000, b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16_000, 24); b.writeUInt32LE(32_000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(2000 * Math.sin(i / 8)), 44 + i * 2)
  return Buffer.concat([b, Buffer.from(says)])
}
const attach = (page: Page, name: string, says: string) => page.locator(`${SHOWN_CHAT} .composer input[type="file"]`).setInputFiles([{ name, mimeType: 'audio/wav', buffer: wav(says) }])
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${test.info().project.name}-${name}.png`) }) }

test('no speech model: the file still attaches, and its viewer says so and opens Voice settings', async ({ page }) => {
  await openBotChat(page, 'Bot 01')
  await attach(page, 'memo.wav', 'hello')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Preview memo.wav' }).click()
  const viewer = page.locator('.viewer', { has: page.getByLabel('memo.wav') })
  await expect(viewer.locator('audio')).toBeVisible()
  await expect(viewer).toContainText('No speech model is downloaded on this computer. Download one in Settings > Voice, under More.')
  await shot(page, 'unavailable')
  await viewer.getByRole('button', { name: 'Open Voice settings' }).click()
  await expect(page.getByText('Speech models', { exact: true })).toBeVisible()
})

test('the message is sent while the recording is transcribed; the viewer fills in as it goes', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  expect((await fetch(`${env.url}/api/transcription/local/link`, { method: 'POST', headers: h, body: JSON.stringify({ model: 'base.en', path: MODEL }) })).status).toBe(200)
  await openBotChat(page, 'Bot 01')
  await attach(page, 'standup.wav', 'SLOW')
  const box = page.locator('.composer textarea[placeholder^="Message Bot 01"]')
  await box.fill('what did they decide?')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .doc-card`, { hasText: 'standup.wav' })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: /^Open / }).click()
  const viewer = page.locator('.viewer', { has: page.getByLabel('standup.wav') })
  await expect(viewer).toContainText('Transcribing on this computer: 5%')
  await expect(viewer).toContainText('[00:00] The launch is on Friday.')
  await expect(viewer).not.toContainText('everything we agreed')
  await shot(page, 'running')
  writeFileSync(GO, '')
  await expect(viewer).toContainText('Transcript made on this computer with Base (English). Some words may be wrong.')
  await expect(viewer).toContainText('[01:05] That is everything we agreed')
  await shot(page, 'ready')
})

test('a file that cannot be read says why and offers another try; a silent one is not an error', async ({ page }) => {
  await openBotChat(page, 'Bot 01')
  await attach(page, 'broken.wav', 'BAD')
  await page.getByRole('button', { name: 'Preview broken.wav' }).click()
  const bad = page.locator('.viewer', { has: page.getByLabel('broken.wav') })
  await expect(bad.getByRole('alert')).toContainText('This file could not be read as audio.')
  await expect(bad.getByRole('button', { name: 'Try again' })).toBeVisible()
  await shot(page, 'failed')
  await showChat(page) // a small window shows the viewer in place of the chat
  await attach(page, 'quiet.wav', 'QUIET')
  await page.getByRole('button', { name: 'Preview quiet.wav' }).click()
  await expect(page.locator('.viewer', { has: page.getByLabel('quiet.wav') })).toContainText('No speech found in this recording')
  await shot(page, 'quiet')
})

test('another speech model: the old transcript says what made it, and Transcribe again keeps it on show until the new one is done', async ({ page, env }) => {
  rmSync(GO, { force: true })
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  await openBotChat(page, 'Bot 01')
  await attach(page, 'nota.wav', 'SLOW SPANISH')
  await page.getByRole('button', { name: 'Preview nota.wav' }).click()
  const viewer = page.locator('.viewer', { has: page.getByLabel('nota.wav') }), again = viewer.getByRole('button', { name: 'Transcribe again' })
  await expect(viewer).toContainText('Transcript made on this computer with Base (English). Some words may be wrong.')
  await expect(viewer).toContainText('[00:00] The land some and tose on the V earnest.')
  await expect(again).toBeVisible()
  await shot(page, 'again')
  expect((await fetch(`${env.url}/api/transcription/local/link`, { method: 'POST', headers: h, body: JSON.stringify({ model: 'large-v3', path: MODEL }) })).status).toBe(200) // and it is the chosen one now
  await again.click()
  await expect(viewer).toContainText('Transcribing on this computer: 2%') // the new run has its first words
  await expect(viewer).toContainText('Transcript made on this computer with Base (English). Some words may be wrong.')
  await expect(viewer).toContainText('[00:00] The land some and tose on the V earnest.')
  await expect(viewer).not.toContainText('El lanzamiento')
  await expect(again).toHaveCount(0)
  await shot(page, 'again-running')
  writeFileSync(GO, '')
  await expect(viewer).toContainText('[00:00] El lanzamiento es el viernes.')
  await expect(viewer).toContainText('with Large v3 (multilingual)')
  await expect(viewer).not.toContainText('earnest')
  await expect(again).toBeVisible()
  await shot(page, 'again-done')
})
