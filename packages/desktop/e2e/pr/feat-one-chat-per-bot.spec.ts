import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, deleteBotsItCreates } from '../fixtures'

/** One chat per Bot: opening a Bot shows its Main chat, nothing offers a new thread, Start fresh draws the divider, an old thread opens read only. */
const here = dirname(fileURLToPath(import.meta.url))
const SHOTS = join(here, '../../../../shots-one-chat')
deleteBotsItCreates()

test('one chat per Bot: Main chat, no new thread, Start fresh divider, old thread read only', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  const shot = async (name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }
  const agentOf = async (id: string) => ((await call('GET', '/api/agents')) as any[]).find((a) => a.id === id)
  const bot = await call('POST', '/api/agents', { name: 'Solo' })
  await call('GET', `/api/agents/${bot.id}/threads`) // the Bot's Main chat is flagged now: a thread added below is an old one
  await page.reload()

  // opening a Bot shows its Main chat, as the chat, never a thread item
  await page.locator('.rail').getByRole('button', { name: 'Solo', exact: true }).click()
  const main = page.locator('.cs-chat')
  await expect(main).toBeVisible()
  await expect(page.locator('[data-kind="thread"]')).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="thread"]')).toHaveCount(0)

  // nothing offers a new thread: not the Stage, not the chat menu, not the ⌘N box
  await expect(page.getByRole('button', { name: /new thread/i })).toHaveCount(0)
  await page.mouse.move(1, 1)
  await page.keyboard.press('ControlOrMeta+n')
  const box = page.getByRole('dialog', { name: 'Open anything' })
  await expect(box).toBeVisible()
  await expect(box.getByText(/new thread/i)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('chat-identity').first().click() // the pill's menu
  await expect(page.getByRole('menuitem', { name: /new thread|new chat/i })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Start fresh' })).toBeVisible()
  await page.keyboard.press('Escape')

  // talk a bit, then Start fresh: the same chat, a divider, earlier messages hidden
  const composer = main.getByRole('textbox', { name: 'Message' })
  await composer.fill('first topic: zebras')
  await composer.press('Enter')
  await expect(main.getByText('first topic: zebras', { exact: true })).toBeVisible()
  await expect(main.locator('[data-testid="fresh-divider"]')).toHaveCount(0)
  await expect(main.locator('.composer textarea').first()).toBeEnabled()
  await expect.poll(async () => (await agentOf(bot.id)).status, { timeout: 20_000 }).toBe('idle')
  await page.getByTestId('chat-identity').first().click() // the pill's menu
  await page.getByRole('menuitem', { name: 'Start fresh' }).click()
  const divider = main.locator('[data-testid="fresh-divider"]')
  await expect(divider).toBeVisible()
  await expect(divider).toContainText('New topic · Solo starts with a clean slate. Earlier messages are hidden; show them any time')
  await expect(main.getByText('first topic: zebras', { exact: true })).toHaveCount(0) // cleared from the screen, kept behind Show earlier messages
  expect((await agentOf(bot.id)).currentSessionId).toBe((await call('GET', `/api/agents/${bot.id}/threads`)).find((t: any) => t.main).id) // still the one chat
  await shot('divider')

  // an old thread (from before): listed under Past threads, opens read only
  const Database = createRequire(join(here, '../../../server/package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  db.prepare('INSERT INTO bot_threads(id, agent_id, data) VALUES(?,?,?)').run('old-thread-1', bot.id, JSON.stringify({ id: 'old-thread-1', agentId: bot.id, title: 'Planning the offsite', createdAt: now - 9e6, lastActivityAt: now - 8e6, lastMessage: 'Book the venue' }))
  const entry = (seq: number, kind: string, body: unknown) => db.prepare('INSERT INTO entries(entry_id, agent_id, session_id, seq, updated_seq, kind, data) VALUES(?,?,?,?,?,?,?)').run(`old-e${seq}`, bot.id, 'old-thread-1', 9_000_000 + seq, 9_000_000 + seq, kind, JSON.stringify({ seq: 9_000_000 + seq, updatedSeq: 9_000_000 + seq, entryId: `old-e${seq}`, agentId: bot.id, sessionId: 'old-thread-1', body, createdAt: now - 8e6 + seq }))
  entry(1, 'user_message', { kind: 'user_message', text: 'Can you plan the offsite?', initiator: 'user' })
  entry(2, 'assistant_text', { kind: 'assistant_text', text: 'Sure. First step: book the venue.', streaming: false })
  db.close()
  await page.reload() // the app learns the list on load
  await expect(main).toBeVisible()
  await page.getByTestId('chat-identity').first().click() // the pill's menu
  await page.getByRole('menuitem', { name: /Past threads/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Planning the offsite/ }).click()
  const old = page.locator('.stage-item[data-kind="history"]:not(.kept)')
  await expect(old).toBeVisible()
  await expect(old.getByTestId('old-thread-banner')).toHaveText('Old thread · read only')
  await expect(old.getByText('Sure. First step: book the venue.')).toBeVisible()
  await expect(old.getByRole('textbox', { name: 'Message' })).toHaveCount(0) // no composer
  await expect(old.getByRole('button', { name: 'Chat menu' })).toHaveCount(0)
  await shot('old-thread-read-only')
})
