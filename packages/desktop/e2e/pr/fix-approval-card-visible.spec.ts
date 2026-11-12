import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { boxOf, expect, test, type Box } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
}
const FILLER = 'filler line\n\n'.repeat(40)
const resize = (env: Env, w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])
const hit = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const SHOTS = process.env.ACV_SHOTS // optional: where to drop screenshots to look at

test.describe('waiting approval card is never hidden behind the composer', () => {
  let saved: any
  let restore: (() => void) | undefined
  test.beforeEach(async ({ env }) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({
      acv: { match: 'acv write', tool: 'box_write_file', input: { path: 'acv.txt', content: 'hello' } },
      acvtall: { match: 'acv tall', tool: 'box_write_file', input: { path: 'acv-tall.txt', content: Array.from({ length: 60 }, (_, i) => `line ${i} of a long file`).join('\n') } },
      ...JSON.parse(before),
    }, null, 2))
    restore = () => writeFileSync(env.fakeScript, before)
  })
  test.afterEach(async ({ env }) => {
    restore?.()
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    if (saved) await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...saved })
    saved = undefined
    await resize(env, 1600, 1000)
  })
  const askEverything = async (env: Env) => {
    const s = await call(env, 'GET', '/api/settings')
    saved = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }
    await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
  }
  /** Long transcript, then a waiting card at the end of it. */
  const waitingCard = async (page: Page, env: Env, bot: string, trigger = 'acv write') => {
    await askEverything(env)
    await openBot(page, bot)
    for (const t of ['acv one', 'acv two']) {
      await send(page, `${t}\n${FILLER}`)
      await expect(page.locator('.assistant .md', { hasText: t }).last()).toBeVisible({ timeout: 20_000 })
    }
    await send(page, trigger)
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 20_000 })
    return card
  }
  /** Approve is inside the transcript viewport, above the composer; the card's hint does not sit under the "Replying will skip" note. */
  const expectClear = (page: Page, card: Locator, msg: string) => expect.poll(async () => {
    const approve = await boxOf(card.getByRole('button', { name: /^Approve/ }))
    const tr = await boxOf(page.locator('.transcript')), comp = await boxOf(page.locator('.composer'))
    const note = page.locator('.slash-hint')
    const noteHit = (await note.count()) ? hit(await boxOf(card.locator('.approval-hint').first()), await boxOf(note)) : false
    return approve.y >= tr.y - 1 && approve.y + approve.height <= tr.y + tr.height + 1 && approve.y + approve.height <= comp.y + 1 && !noteHit
  }, { message: msg, timeout: 8000 }).toBe(true)
  const leaveAndBack = async (page: Page, back: string, other: string) => { await openBot(page, other); await openBot(page, back) }

  test('reopening a chat lands on the card: after leaving, after a reload, and over a scrolled-up restore', async ({ page, env }) => {
    await resize(env, 1100, 640)
    const card = await waitingCard(page, env, 'Bot 07')
    await expectClear(page, card, 'fresh card')
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'waiting-card.png') })
    await leaveAndBack(page, 'Bot 07', 'Bot 08')
    await expectClear(page, card, 'after leaving and coming back')
    await page.reload(); await page.locator('.rail').waitFor()
    await openBot(page, 'Bot 07')
    await expectClear(page, card, 'after a reload')
    await page.locator('.transcript').evaluate((el) => { el.scrollTop = 0 })
    await leaveAndBack(page, 'Bot 07', 'Bot 08')
    await expectClear(page, card, 'reopened after scrolling up (restored scrollTop is overridden)')
  })

  test('a card taller than the visible area still shows Approve clear of the composer', async ({ page, env }) => {
    await resize(env, 1100, 360)
    const card = await waitingCard(page, env, 'Bot 09', 'acv tall')
    // revealCard's own threshold: the card is taller than the transcript's visible area (client height minus both scroll paddings)
    const room = await page.locator('.transcript').evaluate((el) => { const c = getComputedStyle(el); return el.clientHeight - parseFloat(c.scrollPaddingTop) - parseFloat(c.scrollPaddingBottom) })
    const h = (await boxOf(card)).height
    console.log(`tall card: height ${h}, room ${room}`)
    expect(h, 'the card must be taller than revealCard room for this to mean anything').toBeGreaterThan(room)
    await expectClear(page, card, 'tall card')
    await page.locator('.transcript').evaluate((el) => { el.scrollTop = 0 })
    await leaveAndBack(page, 'Bot 09', 'Bot 08')
    await expectClear(page, card, 'tall card reopened after scrolling up')
  })

  test('Inbox "Open" lands on that card, and the row names its Bot and offers Allow for this chat', async ({ page, env }) => {
    await resize(env, 1100, 640)
    const card = await waitingCard(page, env, 'Bot 10')
    await openBot(page, 'Bot 08')
    await page.getByRole('button', { name: /^Inbox/ }).click()
    const row = page.locator('.inbox-row').filter({ has: page.getByRole('button', { name: 'Allow for this chat' }) })
    await expect(row.locator('.item-title')).toContainText('Bot 10:')
    await row.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(card).toBeVisible()
    await expectClear(page, card, 'Inbox Open')
  })

  test('Inbox: Deny all hides under a Bot filter, shows without one, and two clicks clear the rows', async ({ page, env }) => {
    await waitingCard(page, env, 'Bot 11')
    await page.getByRole('button', { name: /^Inbox/ }).click()
    const needs = page.getByRole('region', { name: 'Needs you' })
    await expect(needs.locator('.inbox-row')).not.toHaveCount(0)
    await page.getByLabel('Bot', { exact: true }).selectOption({ label: 'Bot 11' })
    await expect(needs.getByRole('button', { name: /^Deny all/ })).toHaveCount(0)
    await page.getByLabel('Bot', { exact: true }).selectOption({ label: 'All Bots' })
    await needs.getByRole('button', { name: 'Deny all', exact: true }).click()
    await needs.getByRole('button', { name: 'Deny all waiting?' }).click()
    await expect(needs.getByRole('button', { name: /^Deny all/ })).toHaveCount(0, { timeout: 10_000 })
    await expect(needs.getByRole('button', { name: /^Approve$/ })).toHaveCount(0)
    expect(await call(env, 'GET', '/api/approvals')).toEqual([])
  })

  test('Autonomy shows the count and a link, no Approve/Deny; Open Inbox lands on Inbox', async ({ page, env }) => {
    await waitingCard(page, env, 'Bot 12')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Autonomy')
    const sec = page.getByRole('region', { name: 'Needs your OK' })
    await expect(sec).toContainText('waiting in Inbox')
    await expect(sec.getByRole('button', { name: /^(Approve|Deny|Not now)/ })).toHaveCount(0)
    await sec.getByRole('button', { name: 'Open Inbox' }).click()
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
  })

  test('⋯ menu: hidden until opened; Esc and ⌘↵ never decide while it is open; Esc on the closed card denies', async ({ page, env }) => {
    const card = await waitingCard(page, env, 'Bot 13')
    const more = card.locator('.approval-more')
    const always = card.getByRole('button', { name: 'Always allow' })
    const pendingIds = async () => ((await call(env, 'GET', '/api/approvals')) as { approvalId: string }[]).map((a) => a.approvalId)
    const before = await pendingIds()
    expect(before.length).toBe(1)
    await expect(card.getByRole('button', { name: 'Allow for this chat' })).toBeVisible()
    await expect(always).toBeHidden()
    await more.locator('summary').click()
    await expect(always).toBeVisible()
    await expect(more).toContainText('in every chat with') // the visible hint that tells it apart from Allow for this chat
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'more-open.png') })
    await page.keyboard.press('ControlOrMeta+Enter')
    await page.waitForTimeout(400)
    await expect(more).toHaveJSProperty('open', true)
    expect(await pendingIds()).toEqual(before)
    await page.keyboard.press('Escape')
    await expect(more).toHaveJSProperty('open', false)
    await expect(always).toBeHidden()
    await page.waitForTimeout(400)
    await expect(card).toBeVisible()
    expect(await pendingIds()).toEqual(before) // still waiting: nothing was denied
    await more.locator('summary').click() // Esc with focus on an item
    await always.focus()
    await page.keyboard.press('Escape')
    await expect(more).toHaveJSProperty('open', false)
    expect(await pendingIds()).toEqual(before)
    await card.focus()
    await page.keyboard.press('Escape') // closed: Esc is Deny, as before
    await expect(card).toHaveCount(0)
    expect(await pendingIds()).toEqual([])
  })

  test('⋯ > Always allow resolves the card and grants the tool to the Bot (clicked through the menu)', async ({ page, env }) => {
    const card = await waitingCard(page, env, 'Bot 14')
    const bot = ((await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 14')!
    try {
      await card.locator('.approval-more > summary').click()
      await card.getByRole('button', { name: 'Always allow' }).click()
      await expect(card).toHaveCount(0)
      await expect.poll(async () => (((await call(env, 'GET', '/api/agents')) as { id: string; allowTools?: string[] }[]).find((a) => a.id === bot.id)?.allowTools ?? []) as string[]).toContain('box_write_file')
      expect(await call(env, 'GET', '/api/approvals')).toEqual([])
    } finally { await call(env, 'PATCH', `/api/agents/${bot.id}`, { allowTools: [] }) }
  })
})
