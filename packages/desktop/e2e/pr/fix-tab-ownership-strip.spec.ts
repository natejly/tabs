import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Whose tab is it: yours first (web pages, panels), then a labelled group for the Bot's own browser. Every tab, yours or the Bot's, belongs to the Bot whose workspace it was opened in; switching Bots swaps the strip.
// Chat only: the pages chip counts every open tab. Seeded Stage state, loopback addresses only (nothing is fetched from the internet).
const SHOTS = join(tmpdir(), 'tabstrip-after')

test('owner tabs first, labelled Bot group, hover says whose, each Bot has its own tabs, Chat only counts tabs', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png`, clip: { x: 0, y: 0, width: vp.width, height: 90 } })
  const auth = { authorization: `Bearer ${env.token}` }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: auth })).json()) as { id: string; name: string }[]
  const A = agents.find((a) => a.name === 'Bot 01')!, B = agents.find((a) => a.name === 'Bot 02')!
  await page.evaluate(([a, b]) => {
    const web = (n: string, bot: string) => ({ kind: 'web', ref: `own${n}`, botId: bot, title: `Mine ${n}` })
    localStorage.setItem('boathouse.stage', JSON.stringify({ v: 3, items: [web('1', a), { kind: 'browser', ref: a, botId: a, title: 'Browser' }, web('2', a), web('3', b), { kind: 'pane', ref: 'Details', botId: a, title: 'Details' }, { kind: 'browser', ref: b, botId: b, title: 'Browser' }], current: 'web:own1', split: null, half: 0.5, shown: true, ratio: 0.58, mru: [] }))
    localStorage.setItem('boathouse.web.urls', JSON.stringify({ own1: 'http://127.0.0.1:9/one', own2: 'http://127.0.0.1:9/two', own3: 'http://127.0.0.1:9/three' }))
  }, [A.id, B.id])
  await page.reload(); await page.locator('.rail').waitFor()
  const stage = async (on: boolean) => { const cs = page.locator('.chat-stage'); if ((await cs.getAttribute('data-stage')) !== (on ? 'on' : 'off')) await page.keyboard.press('ControlOrMeta+i'); await expect(cs).toHaveAttribute('data-stage', on ? 'on' : 'off') } // a Bot switch may restore its own layout
  const rail = async (id: string) => { await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await stage(true) }
  const kinds = () => page.locator('.top-rail .bs-tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind))
  const ids = (k: string) => page.locator(`.top-rail .bs-tab[data-kind="${k}"]`).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId))

  await rail(A.id)
  await expect.poll(kinds).toEqual(['web', 'web', 'pane', 'browser']) // yours (pages, then panels), then the Bot's browser
  const label = page.getByTestId('bot-tabs-sep') // a plain divider now: it names the Bot only to assistive tech
  await expect(label).toHaveAttribute('aria-label', "Bot 01's browser")
  await expect(label).toHaveText('')
  const box = (await page.getByTestId('bot-tabs').boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width) // the Bot's group stays on screen
  if (vp.width > 1000) expect(box.x).toBeGreaterThan((await page.locator('.top-rail .bs-tab[data-kind="pane"]').boundingBox())!.x)
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"] .bs-body').first()).toHaveAttribute('title', /In your browser/)
  await expect(page.locator('.top-rail .bs-tab[data-kind="browser"] .bs-body')).toHaveAttribute('title', /In Bot 01's browser/)
  await shot('bot-a')

  const own = await ids('web'), botA = await ids('browser')
  await rail(B.id)
  await expect(label).toHaveAttribute('aria-label', "Bot 02's browser")
  expect(await ids('web')).toHaveLength(1) // B has only the page opened in it
  expect(await ids('web')).not.toContain(own[0]) // none of A's
  expect(await ids('browser')).not.toEqual(botA) // the Bot's own tabs swap
  await expect(page.locator('.top-rail .bs-tab[data-kind="pane"]')).toHaveCount(0) // so do its panels (B has none)
  await shot('bot-b')

  // Chat only: one chip with every open tab (B: its page and its browser); it brings the Stage back on the last one.
  await stage(false)
  const chip = page.getByTestId('pages-chip')
  await expect(chip).toHaveText('2 tabs')
  await shot('chat-only-count')
  await chip.click()
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
})
