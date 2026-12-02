import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, deleteBotsItCreates } from '../fixtures'
import { openStagePanel } from '../stage'

/** The Bot chat has no ⋯ menu: Start fresh, Bot settings and Past threads live in Details; the composer footer reads + / model / permissions / context ring / send. */
const here = dirname(fileURLToPath(import.meta.url))
const SHOTS = process.env.BH_SHOTS ?? '/tmp/feat-chat-details-composer'
deleteBotsItCreates()

test('no chat menu; Details has Start fresh, Bot settings and Past threads; composer footer order', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  const bot = await call('POST', '/api/agents', { name: 'Pilot' })
  await call('GET', `/api/agents/${bot.id}/threads`)
  const Database = createRequire(join(here, '../../../server/package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  db.prepare('INSERT INTO bot_threads(id, agent_id, data) VALUES(?,?,?)').run('old-cd-1', bot.id, JSON.stringify({ id: 'old-cd-1', agentId: bot.id, title: 'Planning the offsite', createdAt: now - 9e6, lastActivityAt: now - 8e6, lastMessage: 'Book the venue' }))
  db.prepare('INSERT INTO entries(entry_id, agent_id, session_id, seq, updated_seq, kind, data) VALUES(?,?,?,?,?,?,?)').run('old-cd-e1', bot.id, 'old-cd-1', 9_100_001, 9_100_001, 'assistant_text', JSON.stringify({ seq: 9_100_001, updatedSeq: 9_100_001, entryId: 'old-cd-e1', agentId: bot.id, sessionId: 'old-cd-1', body: { kind: 'assistant_text', text: 'Sure. First step: book the venue.', streaming: false }, createdAt: now - 8e6 }))
  db.close()
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Pilot', exact: true }).click()
  const chat = page.locator('.cs-chat')
  await expect(chat).toBeVisible()

  // no ⋯ in the chat
  await expect(page.getByTestId('chat-menu')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Chat menu' })).toHaveCount(0)

  // composer footer: + , permissions on the left; context ring, model on the right; then send
  const row = chat.locator('.composer-meta')
  const xs = await Promise.all([
    row.getByRole('button', { name: /^Attach/ }),
    row.getByRole('button', { name: /^Mode:/ }),
    row.getByRole('button', { name: /^Context \d+% full/ }),
    row.getByRole('button', { name: /^Model:/ }),
    row.getByRole('button', { name: /^Send/ }),
  ].map(async (l) => { await expect(l).toBeVisible(); return (await l.boundingBox())!.x }))
  expect(xs, 'footer order').toEqual([...xs].sort((a, b) => a - b))
  await page.screenshot({ path: `${SHOTS}/bot-composer-${info.project.name}.png` })

  const box = chat.getByRole('textbox', { name: 'Message' })
  await box.fill('first topic: zebras'); await box.press('Enter')
  await expect(chat.getByText('first topic: zebras', { exact: true })).toBeVisible()
  await expect.poll(async () => ((await call('GET', '/api/agents')) as any[]).find((a) => a.id === bot.id).status, { timeout: 20_000 }).toBe('idle')

  // Details: Start fresh works, Bot settings scrolls to the editor, Past threads opens read-only history
  const details = await openStagePanel(page, 'Details')
  const sec = details.getByTestId('details-chat')
  await expect(sec.getByRole('button', { name: 'Bot settings' })).toBeVisible()
  await sec.getByRole('button', { name: 'Bot settings' }).click()
  await expect(page.getByTestId('bot-settings')).toBeVisible()
  await expect(sec.getByRole('button', { name: /Planning the offsite/ })).toBeVisible()
  const count = async () => ((await call('GET', `/api/agents/${bot.id}/transcript?limit=200`)) as { entries: unknown[] }).entries.length
  const before = await count()
  await sec.getByRole('button', { name: 'Start fresh' }).click()
  await expect.poll(count).toBeGreaterThan(before) // the fresh divider is a new entry
  await sec.getByRole('button', { name: /Planning the offsite/ }).click()
  const old = page.locator('.stage-item[data-kind="history"]:not(.kept)')
  await expect(old.getByTestId('old-thread-banner')).toHaveText('Old thread · read only')
  await expect(old.getByText('Sure. First step: book the venue.')).toBeVisible()
  await expect(old.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
  await expect(page.getByTestId('chat-menu')).toHaveCount(0)
})
