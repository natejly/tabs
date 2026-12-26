import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, setMainSize, test } from '../fixtures'
import { shownChat } from '../shownChat'

/** The question rail at the chat's right edge, and the toolbar over selected words. */
const here = dirname(fileURLToPath(import.meta.url))
const SHOTS = process.env.BH_SHOTS ?? join(tmpdir(), 'feat-chat-rail')
deleteBotsItCreates()

type Env = { url: string; token: string; root: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
  return r.json() as Promise<any>
}
const FILL = 'The moon pulls on the sea and the water bulges on both sides of the earth. '.repeat(6)
/** A Bot whose chat already holds `n` questions and answers (written straight to the transcript: no turns run). */
async function chatWith(page: Page, env: Env, name: string, n: number, fill = FILL) {
  const bot = await call(env, 'POST', '/api/agents', { name })
  const Database = createRequire(join(here, '../../../server/package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const ins = db.prepare('INSERT INTO entries(entry_id, agent_id, session_id, seq, updated_seq, kind, data) VALUES(?,?,?,?,?,?,?)')
  db.transaction(() => {
    for (let i = 0; i < n * 2; i++) {
      const mine = i % 2 === 0, seq = 1000 + i, kind = mine ? 'user_message' : 'assistant_text', entryId = `${name}-${i}`, k = i / 2 + 1
      const text = mine ? `Question ${k}: how do **tides** work?` : `## Answer ${Math.floor(k)}\n\nIt is *gravity*. ${fill}`
      ins.run(entryId, bot.id, bot.currentSessionId, seq, seq, kind, JSON.stringify({ seq, updatedSeq: seq, entryId, agentId: bot.id, sessionId: bot.currentSessionId, createdAt: Date.now() - 1e6 + i, body: mine ? { kind, text, initiator: 'user' } : { kind, text, streaming: false } }))
    }
  })()
  db.close()
  await page.reload()
  await page.locator('.rail').getByRole('button', { name, exact: true }).click()
  const log = shownChat(page).root.getByRole('log', { name: 'Conversation' })
  await expect(log.getByText(`Question ${n}: how do`)).toBeVisible()
  return { bot, log }
}
const nearEdge = async (page: Page) => { const b = (await shownChat(page).root.locator('.transcript-wrap').boundingBox())!; await page.mouse.move(b.x + b.width - 40, b.y + b.height / 2) }
const opacity = (page: Page) => page.locator('.qrail-list').evaluate((e) => Number(getComputedStyle(e).opacity))
/** The middle of mark `i` of `n`. */
const mark = async (page: Page, i: number, n: number) => { const b = (await page.locator('.qrail-list').boundingBox())!; return { x: b.x + b.width / 2, y: b.y + ((i + 0.5) / n) * b.height } }

test('the question rail: hidden at rest, previews and jumps, works by keyboard', async ({ page, env }, info) => {
  mkdirSync(SHOTS, { recursive: true })
  const shot = (s: string) => page.screenshot({ path: join(SHOTS, `${s}-${info.project.name}.png`) })
  const { log } = await chatWith(page, env, 'Railer', 12)
  const rail = page.getByRole('list', { name: 'Questions in this chat' })
  await expect(rail.getByRole('button')).toHaveCount(12)
  await page.mouse.move(400, 300)
  await expect.poll(() => opacity(page)).toBe(0)
  await shot('rail-rest')

  await nearEdge(page)
  await expect.poll(() => opacity(page)).toBe(1)
  await expect(rail.getByRole('button', { name: 'Question 12: how do tides work?' })).toHaveAttribute('aria-current', 'true')
  // the marks sit beside the words, never on them
  const marks = (await rail.boundingBox())!, row = (await log.locator('.msg-user').last().boundingBox())!
  expect(marks.x).toBeGreaterThanOrEqual(row.x + row.width)

  const third = await mark(page, 2, 12)
  await page.mouse.move(third.x, third.y)
  const card = page.locator('.qrail-card')
  await expect(card.locator('.qrail-q')).toHaveText('Question 3: how do tides work?')
  await expect(card.locator('.qrail-a')).toContainText('Answer 3 It is gravity.')
  const c = (await card.boundingBox())!
  expect(c.x + c.width).toBeLessThanOrEqual(marks.x)
  await page.waitForTimeout(250) // the card has faded in: for the picture
  await shot('rail-hover')
  const fifth = await mark(page, 4, 12)
  await page.mouse.move(fifth.x, fifth.y)
  await expect(card.locator('.qrail-q')).toHaveText('Question 5: how do tides work?')

  await page.mouse.click(third.x, third.y)
  const q3 = log.getByText('Question 3: how do')
  await expect(q3).toBeInViewport()
  await expect(log.locator('.entry-flash')).toContainText('Question 3')
  await expect.poll(async () => (await q3.boundingBox())!.y - (await log.boundingBox())!.y).toBeLessThan(120)
  await expect(rail.locator('[aria-current]')).toHaveAccessibleName('Question 3: how do tides work?')
  await expect(log.locator('.entry-flash .bubble.user')).not.toHaveCSS('outline-style', 'none') // the highlight shows around the bubble
  await shot('rail-jumped')

  // one tab stop; arrows, Home, End, Enter, Escape
  await page.mouse.move(400, 300)
  await expect(card).toHaveCount(0)
  await expect(rail.locator('button[tabindex="0"]')).toHaveCount(1)
  await rail.locator('button[tabindex="0"]').focus()
  await page.keyboard.press('End')
  await expect(rail.getByRole('button', { name: /^Question 12:/ })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(card.locator('.qrail-q')).toHaveText('Question 11: how do tides work?')
  await expect.poll(() => opacity(page)).toBe(1)
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await expect(rail.getByRole('button', { name: /^Question 2:/ })).toBeFocused()
  await page.waitForTimeout(250)
  await shot('rail-keyboard')
  await page.keyboard.press('Enter')
  await expect(log.getByText('Question 2: how do')).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(shownChat(page).box).toBeFocused()

  // Reduce Motion: there at once
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await nearEdge(page)
  const last = await mark(page, 11, 12)
  await page.mouse.click(last.x, last.y)
  await expect(log.getByText('Question 12: how do')).toBeInViewport({ timeout: 500 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  // a screen reader presses one mark's own button, with no pointer and no focus: that one, not the tab stop
  await rail.getByRole('button', { name: /^Question 4:/ }).evaluate((b: HTMLElement) => b.click())
  await expect(log.locator('.entry-flash', { hasText: 'Question 4:' })).toBeVisible()

  // a pane too narrow to spare the room has none
  await setMainSize(env.app, page, 520, 700)
  await expect(page.locator('.qrail')).toBeHidden()
})

test('three questions have no rail', async ({ page, env }) => {
  const { log } = await chatWith(page, env, 'Short', 3, FILL.repeat(4))
  expect(await log.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
  await nearEdge(page)
  await expect(page.locator('.qrail')).toHaveCount(0)
})

test('selected words: a bar that quotes them into the message box and sends nothing', async ({ page, env }, info) => {
  mkdirSync(SHOTS, { recursive: true })
  const { bot, log } = await chatWith(page, env, 'Picker', 2)
  const box = shownChat(page).box, bar = page.getByRole('toolbar', { name: 'Selection' })
  const count = async () => (await call(env, 'GET', `/api/agents/${bot.id}/transcript?limit=50`)).entries.length as number
  const before = await count()
  const answer = log.locator('.assistant.msg p').last()
  const select = (words: string) => answer.evaluate((p, w) => {
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.nodeValue!.indexOf(w)
      if (i < 0) continue
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length)
      getSelection()!.removeAllRanges(); getSelection()!.addRange(r); return
    }
    throw new Error(`no ${w}`)
  }, words)

  await select('water bulges')
  for (const name of ['Quote', 'Explain', 'Shorten', 'Rewrite', 'Copy']) await expect(bar.getByRole('button', { name })).toBeVisible()
  const words = await page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().top)
  await expect.poll(async () => { const b = (await bar.boundingBox())!; return Math.round(words - (b.y + b.height)) }).toBe(8) // 8px above, once it has risen into place
  expect((await bar.boundingBox())!.x).toBeGreaterThanOrEqual(12)
  await page.screenshot({ path: join(SHOTS, `selection-${info.project.name}.png`) })

  await bar.getByRole('button', { name: 'Explain' }).click()
  await expect(box).toHaveValue('> water bulges\n\nExplain this.')
  await expect(box).toBeFocused()
  await expect(bar).toHaveCount(0)
  await box.fill('')
  await select('both sides')
  await bar.getByRole('button', { name: 'Shorten' }).click()
  await expect(box).toHaveValue('> both sides\n\nMake this shorter.')
  await box.fill('')

  await env.app.evaluate(({ clipboard }) => clipboard.writeText('old'))
  await select('the earth')
  await bar.getByRole('button', { name: 'Copy' }).click()
  await expect.poll(() => env.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('the earth')
  await expect(box).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  await select('pulls on')
  await expect(bar).toBeVisible()
  await answer.hover()
  await page.mouse.wheel(0, -200)
  await expect(bar).toHaveCount(0)

  // by the pointer: it waits for the button to come up, and a press elsewhere puts it away
  await answer.scrollIntoViewIfNeeded()
  const r = (await answer.boundingBox())!
  await page.mouse.move(r.x + 4, r.y + 8); await page.mouse.down()
  await page.mouse.move(r.x + 200, r.y + 8, { steps: 5 })
  await expect(bar).toHaveCount(0)
  await page.mouse.up()
  await expect(bar).toBeVisible()
  await page.mouse.click(20, 500)
  await expect(bar).toHaveCount(0)
  expect(await count()).toBe(before) // nothing was sent
})
