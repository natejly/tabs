import { writeFileSync } from 'node:fs'
import { deleteBotsItCreates, expect, test } from '../fixtures'

deleteBotsItCreates()
const KEY = 'ControlOrMeta'
const TILES_KEY = 'tiles.layout'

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
  const say = async (text: string, title: string) => {
    await box.click(); await box.fill(text); await box.press('Enter')
    await expect(page.locator('.chat-area').getByText(text).first()).toBeVisible()
    await expect.poll(async () => { const id = await current(); return (await threads()).find((t) => t.id === id)?.title ?? '' }).not.toBe('') // the row gets its title
    await call('PATCH', `/api/agents/${bot.id}/threads/${await current()}`, { title })
    await expect.poll(async () => (await threads()).every((t) => t.state === 'idle')).toBe(true) // the echo reply is done: nothing to ask about
  }
  const press = async (k: string) => { await page.mouse.move(1, 1); await page.keyboard.press(`${KEY}+${k}`) } // pointer away: a hover popover (context bar) would take the key first, by design

  await page.locator('.rail').getByRole('button', { name: 'Kite', exact: true }).click()
  await expect(tabs).toHaveCount(1)

  // The Bot's only thread: Cmd+W does nothing but hint.
  await box.click()
  await press('w')
  await expect(toast).toContainText('only thread')
  await expect(tabs).toHaveCount(1)
  expect(page.isClosed()).toBe(false)

  // Cmd+T from the composer starts a thread; the first one needs a message to be worth keeping.
  await say('plan the trip', 'Plan the Lisbon trip')
  await press('t')
  await expect(tabs).toHaveCount(2)
  await expect(page.getByRole('tab', { selected: true })).toContainText('New thread')
  await say('weekly review please', 'Weekly review')
  await expect(page.getByRole('tab', { name: /Weekly review/, selected: true })).toBeVisible()

  // Cmd+W: the open thread leaves the strip (kept, archived), the other one opens, and Undo brings it back.
  await press('w')
  await expect(page.getByRole('tab', { name: /Weekly review/ })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: /Lisbon/, selected: true })).toBeVisible()
  await expect(toast).toContainText('Closed "Weekly review"')
  const kept = (await threads()).find((t) => t.title === 'Weekly review')
  expect(kept?.archived).toBe(true)
  const entries = (await call('GET', `/api/agents/${bot.id}/transcript?sessionId=${kept.id}&limit=20`)) as any
  expect(JSON.stringify(entries)).toContain('weekly review please') // the messages are still there
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('tab', { name: /Weekly review/, selected: true })).toBeVisible()
  expect((await threads()).find((t) => t.title === 'Weekly review')?.archived).toBe(false)

  // A running thread asks first; Cancel keeps it, "Close anyway" archives it and the run goes on.
  await press('t')
  await box.fill('hold long'); await box.press('Enter')
  await expect.poll(async () => (await threads()).find((t) => t.state === 'working')?.id ?? '').not.toBe('')
  const running = (await threads()).find((t) => t.state === 'working')!
  await call('PATCH', `/api/agents/${bot.id}/threads/${running.id}`, { title: 'Long job' })
  await press('w')
  const ask = page.getByRole('dialog').filter({ hasText: 'still working' })
  await expect(ask).toContainText('Kite is still working in this thread')
  await expect(ask).toContainText('keeps running in the background')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('tab', { name: /Long job/, selected: true })).toBeVisible()
  await press('w')
  await ask.getByRole('button', { name: 'Close anyway' }).click()
  await expect(page.getByRole('tab', { name: /Long job/ })).toHaveCount(0)
  const after = (await threads()).find((t) => t.id === running.id)!
  expect(after.archived).toBe(true)
  expect(after.state).toBe('working')

  // A menu or popover that is open takes Cmd+W instead of the thread.
  const open = tabs.count()
  await page.getByRole('button', { name: 'All threads' }).click()
  const list = page.getByRole('listbox', { name: 'All threads' })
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

test('in split screen Cmd+W closes the focused tile, not a thread', async ({ page, env }) => {
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]
  const a = agents.find((x) => x.name === 'Bot 01')!, b = agents.find((x) => x.name === 'Bot 02')!
  await page.evaluate(([x, y, k]) => { localStorage.setItem(k!, JSON.stringify({ dir: 'row', a: { bot: x }, b: { bot: y }, ratio: 0.5 })); localStorage.setItem('tiles.focus', x!) }, [a.id, b.id, TILES_KEY] as const)
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Bot 01 tile' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Bot 02 tile' })).toBeVisible()
  await page.mouse.move(1, 1)
  await page.keyboard.press(`${KEY}+w`)
  await expect(page.getByRole('group', { name: /tile$/ })).toHaveCount(0) // one tile left: the split ends
  await expect(page.locator('.composer textarea')).toBeVisible()
  expect(page.isClosed()).toBe(false)
})
