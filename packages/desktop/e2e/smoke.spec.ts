import { openLibraryFile } from './library'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from './fixtures'

/**
 * Smoke test before merges (`pnpm smoke`): chat, files and handoffs, one short independent test each.
 * Covered by the scripted fake model; the real box (container) and real model are not.
 */
type Entry = { match: string; tool: string; input: Record<string, unknown> }
/** Adds scripted replies to the fake model for one test (it re-reads the file on every call); the returned fn restores the file. */
function script(file: string, extra: Record<string, Entry>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}
const openBot = openBotChat // waits for this Bot's own composer: a Main chat is already open, so any composer proves nothing
const send = async (page: Page, text: string) => {
  const box = page.locator(`${SHOWN_CHAT} .composer:visible textarea`)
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
  await expect.poll(() => page.locator(`${SHOWN_CHAT} .transcript:visible`).innerText().then((t) => t.split('smoke hello').length - 1), { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)
  await boot()
  await openBot(page, 'Bot 02')
  await expect(page.locator(`${SHOWN_CHAT} .transcript:visible`)).toContainText('Mock reply:')
  await expect(page.locator(`${SHOWN_CHAT} .transcript:visible`)).toContainText('smoke hello')
})

test('smoke files: open a file in the Library, edit, save, and the server has the new text', async ({ page, env }) => {
  const id = await botId(env, 'Bot 01')
  const pane = await openLibraryFile(page, 'Bot 01', 'notes.txt')
  await pane.getByRole('radio', { name: 'Edit' }).click()
  const editor = page.getByLabel('Edit notes.txt')
  await editor.click()
  await page.keyboard.type('SMOKE-MARKER')
  await page.keyboard.press('Meta+s')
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
  // The Claude plan has no native tool search, so auto mode defers request_handoff behind tool_search; the scripted model calls it directly.
  const sUrl = `${env.url}/api/settings`, sHdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const cur = (await (await fetch(sUrl, { headers: sHdr })).json()) as { loop: Record<string, unknown> }
  await fetch(sUrl, { method: 'PUT', headers: sHdr, body: JSON.stringify({ ...cur, loop: { ...cur.loop, toolSearch: 'off' } }) })
  try {
    const id = await botId(env, 'Bot 05')
    await openBot(page, 'Bot 05')
    const card = page.locator(`${SHOWN_CHAT} .transcript:visible`).getByText('Sign in to the portal for me')
    await send(page, 'smoke handoff cancel')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Take control', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.locator(`${SHOWN_CHAT} .transcript:visible`)).toContainText('Done.', { timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)

    await send(page, 'smoke handoff back')
    await expect(page.locator(`${SHOWN_CHAT} .transcript:visible`).getByText('Type the code from your phone')).toBeVisible({ timeout: 20_000 })
    const r = await fetch(`${env.url}/api/agents/${id}/display/control`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: false, note: 'code entered' }) })
    expect(r.ok).toBe(true)
    await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0, { timeout: 20_000 })
    await expect(page.locator(`${SHOWN_CHAT} .transcript:visible`)).toContainText('Done.')
  } finally { restore(); await fetch(sUrl, { method: 'PUT', headers: sHdr, body: JSON.stringify(cur) }) }
})
