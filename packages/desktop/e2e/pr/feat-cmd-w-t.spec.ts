import { writeFileSync } from 'node:fs'
import { deleteBotsItCreates, expect, test } from '../fixtures'

deleteBotsItCreates()
const KEY = 'ControlOrMeta'

test('Cmd+T makes a thread, Cmd+W closes it without deleting, with a prompt for a running one and the right order of things it closes', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  writeFileSync(env.fakeScript, JSON.stringify({ long: { match: 'hold long', reply: 'Done.', holdMs: 30_000 } }))
  const bot = await call('POST', '/api/agents', { name: 'Kite' })
  const threads = (): Promise<any[]> => call('GET', `/api/agents/${bot.id}/threads`)
  const current = async () => ((await call('GET', '/api/agents')) as any[]).find((a) => a.id === bot.id).currentSessionId as string
  const tabs = page.getByRole('tab')
  const box = page.locator('.composer textarea')
  const toast = page.locator('.toast')
  const say = async (text: string, title: string): Promise<string> => {
    await box.click(); await box.fill(text); await box.press('Enter')
    await expect(page.locator('.wb-pane').getByText(text).first()).toBeVisible()
    // the thread that got the message (found by its text: the Bot's open thread is the window's choice now), renamed
    let id = ''
    await expect.poll(async () => { id = (await threads()).find((t) => `${t.title} ${t.lastMessage}`.toLowerCase().includes(text.slice(0, 10)))?.id ?? ''; return id }).not.toBe('')
    await call('PATCH', `/api/agents/${bot.id}/threads/${id}`, { title })
    return id
    await expect.poll(async () => (await threads()).every((t) => t.state === 'idle')).toBe(true) // the echo reply is done: nothing to ask about
  }
  const press = async (k: string) => { await page.mouse.move(1, 1); await page.keyboard.press(`${KEY}+${k}`) } // pointer away: a hover popover (context bar) would take the key first, by design

  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await expect(tabs).toHaveCount(0) // Main chats live on the rail: the strip holds work only
  const mainPane = page.locator(`.wb-pane[data-tab="main:${bot.id}"]`)
  await expect(mainPane).toBeVisible()

  // Cmd+T from the composer starts a thread; the first one needs a message to be worth keeping.
  const first = await say('plan the trip', 'Plan the Lisbon trip')
  const before = await tabs.count()
  await press('t')
  await expect(tabs).toHaveCount(before + 1)
  await page.getByRole('listbox', { name: 'New tab choices' }).getByRole('option', { name: /^Kite/ }).click() // the blank tab becomes a new thread with Kite
  await expect(page.getByRole('tab', { selected: true })).toContainText('New thread')
  const second = await say('weekly review please', 'Weekly review')
  // the new thread is its own conversation: the message is in it and not in the old one
  expect(second).not.toBe(first)
  const text = async (id: string) => JSON.stringify(await call('GET', `/api/agents/${bot.id}/transcript?sessionId=${id}&limit=20`))
  expect(await text(second)).toContain('weekly review please')
  expect(await text(first)).not.toContain('weekly review please')
  expect(await text(first)).toContain('plan the trip')
  await expect(page.getByRole('tab', { name: /Weekly review/, selected: true })).toBeVisible()

  await expect.poll(async () => (await threads()).every((t) => t.state === 'idle')).toBe(true) // nothing is running: no ask
  await page.waitForTimeout(500) // the window's thread list has caught up
  // Cmd+W: the open thread leaves the strip (kept, archived), the other one opens, and Undo brings it back.
  await press('w')
  await expect(page.getByRole('tab', { name: /Weekly review/ })).toHaveCount(0)
  await expect(mainPane).toBeVisible() // the pane goes back to the Bot's Main chat
  await expect(toast).toContainText('Closed "Weekly review"')
  const kept = (await threads()).find((t) => t.title === 'Weekly review')
  expect(kept?.archived).toBe(true)
  const entries = (await call('GET', `/api/agents/${bot.id}/transcript?sessionId=${kept.id}&limit=20`)) as any
  expect(JSON.stringify(entries)).toContain('weekly review please') // the messages are still there
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('tab', { name: /Weekly review/, selected: true })).toBeVisible()
  expect((await threads()).find((t) => t.title === 'Weekly review')?.archived).toBe(false)

  // A running thread asks first; Cancel keeps it, "Close anyway" archives it and the run goes on.
  await box.click()
  await press('t')
  await page.getByRole('listbox', { name: 'New tab choices' }).getByRole('option', { name: /^Kite/ }).click()
  await page.waitForTimeout(3000); console.log('N2', await page.locator('.wb-strip [role=tab]').evaluateAll((e) => e.map((x) => x.textContent + ':' + x.getAttribute('aria-selected'))), JSON.stringify((await threads()).map((t) => [t.title, t.archived, t.state])), await current())
  await expect(page.getByRole('tab', { name: /New thread/, selected: true })).toBeVisible()
  await box.fill('hold long'); await box.press('Enter')
  await expect.poll(async () => (await threads()).find((t) => t.state === 'working')?.id ?? '').not.toBe('')
  const running = (await threads()).find((t) => t.state === 'working')!
  await call('PATCH', `/api/agents/${bot.id}/threads/${running.id}`, { title: 'Long job' })
  await press('w')
  const ask = page.getByRole('dialog').filter({ hasText: 'still working' })
  await expect(ask).toContainText('still working in this thread')
  await expect(ask).toContainText('keeps running in the background')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('tab', { name: /Long job/, selected: true })).toBeVisible()
  await press('w')
  await ask.getByRole('button', { name: 'Close anyway' }).click()
  await expect(page.getByRole('tab', { name: /Long job/ })).toHaveCount(0)
  await expect.poll(async () => (await threads()).find((t) => t.id === running.id)?.archived).toBe(true) // the archive lands just after the tab leaves
  const after = (await threads()).find((t) => t.id === running.id)!
  expect(after.state).toBe('working')

  // A menu, popover or the open box that is open takes Cmd+W instead of the thread.
  const open = tabs.count()
  await press('n') // the ⌘N box (it replaced the All threads popover)
  const list = page.getByRole('dialog', { name: 'Open anything' })
  await expect(list).toBeVisible()
  await press('w')
  await expect(list).toHaveCount(0)
  expect(await tabs.count()).toBe(await open)

  // Quick Look takes it before the thread, and the thread stays.
  const cur = await current()
  await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click()
  await page.locator('.lib-rail .lib-row', { hasText: 'Bot 01' }).click()
  await page.locator('.lib-card-main').first().click()
  const ql = page.getByRole('dialog', { name: /Quick Look/ })
  await expect(ql).toBeVisible()
  await press('w')
  await expect(ql).toHaveCount(0)
  expect(await current()).toBe(cur)
  expect((await threads()).filter((t) => !t.archived).length).toBe(2)

  // Cmd+W never closes the window, and the app menu no longer holds it: Close Window is Cmd+Shift+W.
  expect(page.isClosed()).toBe(false)
  const accels = await env.app.evaluate(({ Menu }) => {
    const out: string[] = []
    const walk = (items: Electron.MenuItem[]) => { for (const i of items) { out.push(`${i.role ?? ''}|${i.label}|${i.accelerator ?? ''}`); if (i.submenu) walk(i.submenu.items) } }
    walk(Menu.getApplicationMenu()!.items)
    return out
  })
  expect(accels.filter((a) => /\|(CmdOrCtrl|Cmd|Command|Ctrl|Control)\+W$/i.test(a))).toEqual([])
  expect(accels).toContain('close|Close Window|CmdOrCtrl+Shift+W')
  expect(accels).toContain('|Reveal logs|') // items the app adds survived the rebuild
})

test('in split screen Cmd+W closes the focused tile, not a thread', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('small'), 'the 900px window is under the split threshold')
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await page.mouse.move(1, 1)
  await page.keyboard.press(`${KEY}+n`) // open anything: Bot 02 beside
  const box = page.getByRole('dialog', { name: 'Open anything' })
  await box.getByRole('combobox').fill('Bot 02')
  await page.keyboard.press('Shift+Enter')
  await expect(page.locator('.tile')).toHaveCount(2)
  await page.mouse.move(1, 1)
  await page.keyboard.press(`${KEY}+w`)
  await expect(page.locator('.tile')).toHaveCount(0) // one pane left: the split ends
  await expect(page.locator('.composer textarea')).toBeVisible()
  expect(page.isClosed()).toBe(false)
})

test('Cmd+W on a Main-chat pane does nothing alone and closes the pane when split: nothing is archived, no tab is made', async ({ page, env }, info) => {
  const call = async (path: string, body?: unknown) => (await fetch(env.url + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json() as Promise<any>
  const bot = await call('/api/agents', { name: 'Kite' })
  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  const mainPane = page.locator(`.wb-pane[data-tab="main:${bot.id}"]`)
  await expect(mainPane).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(0)
  await page.locator('.composer textarea').click()
  await page.mouse.move(1, 1)
  await page.keyboard.press(`${KEY}+w`)
  expect(page.isClosed()).toBe(false)
  await expect(mainPane).toBeVisible() // the only pane: nothing happens
  const list = (await call(`/api/agents/${bot.id}/threads`)) as any[]
  expect(list.filter((t) => t.archived)).toEqual([])
  expect(list.filter((t) => t.main)).toHaveLength(1)
  if (info.project.name.startsWith('small')) return // the 900px window is under the split threshold
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).hover()
  await page.getByRole('button', { name: 'Open beside' }).click() // the rail hover card
  await expect(page.locator('.tile')).toHaveCount(2)
  await page.mouse.move(1, 1)
  await page.keyboard.press(`${KEY}+w`)
  await expect(page.locator('.tile')).toHaveCount(0) // the focused pane closed; the other stays
  await expect(page.getByRole('tab')).toHaveCount(0)
  expect(((await call(`/api/agents/${bot.id}/threads`)) as any[]).filter((t) => t.archived)).toEqual([])
})
