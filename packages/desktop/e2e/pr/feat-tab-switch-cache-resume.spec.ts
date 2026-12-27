import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// Switching between coding sessions paints what was there: no skeleton or "Loading…", the same scroll position, and no fade in from blank.
const NAMES = { 's-a': 'Alpha work', 's-b': 'Bravo work' } as const
type Id = keyof typeof NAMES

test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

async function fake(page: Page, agentId: string) {
  await page.addInitScript(({ agentId, names }) => {
    const now = Date.now()
    const sess = Object.entries(names).map(([id, title]) => ({ id, agentId, repoId: 'r1', cwd: '/repo', title, prompt: 'p', source: 'user', origin: 'user', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'b/' + id, state: 'idle', live: true, phase: 'running', files: [], costUsd: 0.1, turns: 3, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 1e6, startedAt: now - 9e5, endedAt: now - 1000 }))
    const events = (id: string) => Array.from({ length: 40 }, (_, i) => [
      { seq: i * 2 + 1, at: now - 1e6 + i, kind: 'note', text: `Owner: ask ${i}`, from: 'owner' },
      { seq: i * 2 + 2, at: now - 1e6 + i, kind: 'text', text: `${id} reply ${i}: **bold** and \`code\`.\n\n- one\n- two` },
    ]).flat()
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const orig = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const one = /^\/api\/claude-code\/sessions\/(s-[ab])(\/.*)?$/.exec(u.pathname)
      if (u.pathname !== '/api/claude-code/sessions' && !one) return orig(input, init)
      await new Promise((r) => setTimeout(r, 400)) // slow enough that a view waiting on the server would show its skeleton
      if (!one) return json(sess)
      const [, id, sub] = one
      if (!sub) return json(sess.find((s) => s.id === id))
      if (sub === '/events/stream') return new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } })
      if (sub === '/events') return json(events(id!).filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      return json({}, 404)
    }
  }, { agentId, names: NAMES })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${agentId}"]`).click()
}

const shown = (page: Page) => page.locator('.stage-item:not(.kept)[data-kind="code"]')
const lane = (page: Page, id: Id) => page.locator(`.stage-item[data-tab="code:${id}"] .ct-scroll`)
const open = async (page: Page, id: Id) => {
  await openSessionTab(page, id)
  await expect(shown(page).locator('.ct-scroll')).toContainText(`${id} reply 39`, { timeout: 20_000 })
  if (await page.locator('.cs-chat.over').count()) await page.keyboard.press('ControlOrMeta+o') // at 900px the chat can sit over the Stage: give the tab the window
}
/** Scroll up as the reader does, so the tab stops following the foot. */
const scrollUp = async (page: Page, id: Id, top: number): Promise<number> => {
  await lane(page, id).evaluate((el, top) => { el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })); el.scrollTop = top }, top)
  await page.waitForTimeout(400)
  return lane(page, id).evaluate((el) => Math.round(el.scrollTop))
}
const topOf = (page: Page, id: Id) => lane(page, id).evaluate((el) => Math.round(el.scrollTop))

/** From now on, note any skeleton, spinner or "Loading…" drawn in a shown coding tab, and the opacity a tab is first shown at. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __busy: string[]; __opacity: number[]; __watch?: MutationObserver }
  w.__busy = []; w.__opacity = []
  const look = () => {
    for (const it of document.querySelectorAll<HTMLElement>('.stage-item[data-kind="code"]:not(.kept)')) {
      if (it.querySelector('.skeleton, .skeleton-line, .spinner') || it.textContent?.includes('Loading…')) w.__busy.push(it.dataset.tab!)
      w.__opacity.push(Number(getComputedStyle(it).opacity))
    }
  }
  w.__watch?.disconnect()
  w.__watch = new MutationObserver(look)
  w.__watch.observe(document.querySelector('.stage')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
})
const seen = (page: Page) => page.evaluate(() => { const w = window as unknown as { __busy: string[]; __opacity: number[] }; return { busy: w.__busy, faded: w.__opacity.filter((o) => o < 1) } })

/** Swap the session this tab shows, from the thread rail when it is there, else the header's switcher. */
async function pick(page: Page, id: Id) {
  const row = shown(page).locator(`.ct-threads [data-session="${id}"]`)
  if (await row.isVisible()) return row.click()
  await shown(page).getByTestId('ct-switcher').click()
  await page.locator('[role^="menuitem"]', { hasText: NAMES[id] }).click()
}

test('switching between open session tabs keeps the transcript and its place', async ({ page, env }) => {
  await fake(page, env.throwaway)
  await open(page, 's-a')
  await open(page, 's-b')
  const tab = (id: Id) => page.getByRole('tab', { name: new RegExp(NAMES[id]) }).first()
  await tab('s-a').click()
  const top = await scrollUp(page, 's-a', 300)
  await tab('s-b').click()
  await watch(page)
  await tab('s-a').click()
  await expect(shown(page).locator('.ct-scroll')).toContainText('s-a reply 39')
  expect(await topOf(page, 's-a')).toBe(top)
  expect(await seen(page)).toEqual({ busy: [], faded: [] })
})

test('swapping the session inside one tab and back is the same view, not a reload', async ({ page, env }, info) => {
  await fake(page, env.throwaway)
  await open(page, 's-a')
  const top = await scrollUp(page, 's-a', 300)
  await lane(page, 's-a').evaluate((el) => { (el as unknown as { mark: number }).mark = 1 })
  await pick(page, 's-b')
  await expect(shown(page).locator('.ct-scroll')).toContainText('s-b reply 39', { timeout: 20_000 })
  await expect(page.locator('.stage-item.kept[data-tab="code:s-a"]')).toHaveCount(1)
  await watch(page)
  await pick(page, 's-a')
  await expect(shown(page).locator('.ct-scroll')).toContainText('s-a reply 39')
  expect(await lane(page, 's-a').evaluate((el) => (el as unknown as { mark?: number }).mark)).toBe(1)
  expect(await topOf(page, 's-a')).toBe(top)
  expect(await seen(page)).toEqual({ busy: [], faded: [] })
  await expect(page.locator('.stage-item[data-tab="code:s-b"]')).toHaveClass(/kept/)
  await page.screenshot({ path: info.outputPath('swapped-back.png') })
})

test('a closed session reopens from what was read, with no skeleton', async ({ page, env }, info) => {
  await fake(page, env.throwaway)
  await open(page, 's-a')
  await open(page, 's-b')
  await page.getByRole('tab', { name: /Alpha work/ }).first().click()
  await page.keyboard.press('ControlOrMeta+w')
  await expect(page.locator('.stage-item[data-tab="code:s-a"]')).toHaveCount(0)
  await watch(page)
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await expect(shown(page).locator('.ct-scroll')).toContainText('s-a reply 39')
  expect((await seen(page)).busy).toEqual([])
  await page.screenshot({ path: info.outputPath('reopened.png') })
})

test('a reopened session is at the row it was left on, not just the same pixel', async ({ page, env }) => {
  await fake(page, env.throwaway)
  await open(page, 's-a')
  await open(page, 's-b')
  await page.getByRole('tab', { name: /Alpha work/ }).first().click()
  await scrollUp(page, 's-a', 1500)
  const where = () => lane(page, 's-a').evaluate((box) => {
    const top = box.getBoundingClientRect().top
    const row = [...box.querySelectorAll<HTMLElement>('.ct-text')].find((r) => r.getBoundingClientRect().top >= top)!
    return { seq: row.dataset.seq, off: Math.round(row.getBoundingClientRect().top - top) }
  })
  const left = await where()
  await page.keyboard.press('ControlOrMeta+w')
  await expect(page.locator('.stage-item[data-tab="code:s-a"]')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await expect(shown(page).locator('.ct-scroll')).toContainText('s-a reply 39')
  await expect.poll(async () => (await where()).seq).toBe(left.seq)
  expect(Math.abs((await where()).off - left.off)).toBeLessThanOrEqual(2)
})

test('after a visit to another main view, what was there is instant and what is new still fades in', async ({ page, env }, info) => {
  const srv = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Site</title><body>site') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; name: string }[]
  const first = bots.find((b) => b.id === env.throwaway)!
  const other = bots.find((b) => b.name === 'Bot 02' && b.id !== first.id) ?? bots.find((b) => b.name.startsWith('Bot ') && b.id !== first.id)!
  const crew = (await (await fetch(`${env.url}/api/crews`, { method: 'POST', headers, body: JSON.stringify({ name: 'Keepers', memberIds: [first.id, other.id] }) })).json()) as { id: string }
  try {
    await page.evaluate((url) => localStorage.setItem('boathouse.pinnedSites', JSON.stringify([{ id: 'pin1', url, home: url, title: 'Site' }])), `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`)
    await fake(page, first.id)
    await showChat(page)
    const chat = (name: string) => page.getByRole('region', { name, exact: true })
    const animation = (l: Locator) => l.evaluate((el) => getComputedStyle(el).animationName)
    await expect(chat(`Chat with ${first.name}`)).toBeVisible()

    await page.locator('.rail [data-list="sites"]').getByRole('button').or(page.locator('.rail [data-list="sites"] > *')).first().click()
    await expect(page.locator('.chat-stage')).toBeHidden()
    await page.locator(`.rail-bot[data-id="${first.id}"]`).click()
    await expect(chat(`Chat with ${first.name}`)).toBeVisible()
    expect(await animation(chat(`Chat with ${first.name}`))).toBe('none')

    await page.locator(`.rail-bot[data-id="${other.id}"]`).click()
    await expect(chat(`Chat with ${other.name}`)).toBeVisible()
    expect(await animation(chat(`Chat with ${other.name}`))).toBe('view-in')

    await page.locator(`.rail [data-id="${crew.id}"]`).first().click()
    await expect(chat('Crew Keepers')).toBeVisible()
    expect(await animation(chat('Crew Keepers'))).toBe('view-in')
    await expect(chat('Crew Keepers').locator('[class*="skel"]')).toHaveCount(0, { timeout: 20_000 })
    await page.screenshot({ path: info.outputPath('crew-first-show.png') })

    await page.locator(`.rail-bot[data-id="${first.id}"]`).click()
    expect(await animation(chat(`Chat with ${first.name}`))).toBe('none')
    await open(page, 's-a')
    expect(await animation(shown(page))).toBe('tab-in')
  } finally {
    await fetch(`${env.url}/api/crews/${crew.id}`, { method: 'DELETE', headers })
    srv.close()
  }
})
