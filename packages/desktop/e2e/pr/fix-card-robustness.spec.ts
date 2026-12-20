import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const SHOTS = process.env.CARD_SHOTS // optional: where to drop screenshots to look at
const shot = async (loc: { screenshot(o: { path: string }): Promise<unknown> }, name: string, theme: string) => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await loc.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
}

/** Open the Throwaway Bot with a stubbed transcript (the server is untouched). */
async function openWith(page: import('@playwright/test').Page, env: { url: string; token: string; throwaway: string }, build: (sessionId: string, at: number) => unknown[]) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const entries = build(sessionId, Date.now())
  await page.addInitScript(({ id, entries }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
    // React logs a caught render error to console.error; the fixture fails on any, so mark the deliberate one.
    const err = console.error.bind(console)
    console.error = (...a: unknown[]) => { if (String(a[0] instanceof Error ? a[0].message : a[0]).includes('items.map is not a function')) return; err(...a) }
  }, { id: env.throwaway, entries })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.getByRole('region', { name: 'Chat with Throwaway' })).toBeVisible() // the click swaps the open Main chat (#828): act only once the Throwaway composer is there
}
const base = (sessionId: string, agentId: string, seq: number, at: number, entryId: string, body: unknown) => ({ seq, updatedSeq: seq, entryId, agentId, sessionId, createdAt: at + seq, body })

test('a throwing entry and an unknown kind leave the chat and composer working', async ({ page, env }) => {
  const reports: string[] = []
  await page.route('**/api/errors*', async (r) => { reports.push(r.request().postData() ?? ''); await r.fallback() })
  await openWith(page, env, (s, at) => [
    base(s, env.throwaway, 1, at, 'rb1', { kind: 'assistant_text', text: 'before the bad one' }),
    // items is not an array: `.map` throws while rendering
    base(s, env.throwaway, 2, at, 'rb2', { kind: 'event_line', text: 'bad', items: { length: 1 } }),
    base(s, env.throwaway, 3, at, 'rb3', { kind: 'brand_new_kind', x: 1 }),
    base(s, env.throwaway, 4, at, 'rb4', { kind: 'assistant_text', text: 'after the bad ones' }),
  ])
  await expect(page.getByText('before the bad one')).toBeVisible()
  await expect(page.getByText('after the bad ones')).toBeVisible()
  await expect(page.getByText('This item could not be shown.')).toHaveCount(1)
  await expect(page.getByText('items.map is not a function')).toHaveCount(0) // the error text is Dev mode only
  await expect(page.getByText('This item needs a newer version of Tabs.')).toHaveCount(0) // plain mode's whitelist hides unknown kinds
  await expect(page.getByText('Something went wrong')).toHaveCount(0)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('still typing')
  await expect(box).toHaveValue('still typing')
  await box.fill('')
  expect(reports.filter((r) => r.includes('items.map')).length, 'reported once, not per render').toBe(1)
  // Dev mode shows every kind, so the unknown one degrades visibly, and the bad entry names its error.
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.getByRole('region', { name: 'Chat with Throwaway' })).toBeVisible() // the click swaps the open Main chat (#828): act only once the Throwaway composer is there
  await expect(page.getByText('This item needs a newer version of Tabs.')).toHaveCount(1)
  await expect(page.getByText(/This item could not be shown\. .*items\.map/)).toHaveCount(1)
})

test('a short canvas card is sized to its content, not 70% of the window', async ({ page, env, boot, theme }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw)
  const tsx = `import { Section } from 'boathouse/canvas'\nexport default function Canvas() { return <Section id="s1" title="Tiny">one line</Section> }\n`
  script['card-robust-canvas'] = { match: 'make the tiny canvas', tool: 'canvas_create', input: { title: 'Tiny canvas', tsx } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  try {
    await boot()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    await expect(page.getByRole('region', { name: 'Chat with Throwaway' })).toBeVisible() // the click swaps the open Main chat (#828): act only once the Throwaway composer is there
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('make the tiny canvas')
    await box.press('Enter')
    const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(page.frameLocator('.transcript .canvas-card iframe').getByText('one line')).toBeVisible({ timeout: 15_000 })
    const vh = await page.evaluate(() => window.innerHeight)
    const body = card.locator('.resizable-embed-body')
    await expect.poll(async () => (await body.boundingBox())!.height, { timeout: 10_000 }).toBeLessThan(vh * 0.5)
    expect((await body.boundingBox())!.height).toBeGreaterThanOrEqual(120)
    // the chat card keeps its own border (the Library tile rule no longer overrides it)
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px')
    expect(await card.evaluate((el) => getComputedStyle(el).cursor)).not.toBe('pointer')
    await shot(card, 'canvas', theme)
  } finally { writeFileSync(env.fakeScript, raw) }
})

test('approval with no presentation: plain words up front, raw detail one click away', async ({ page, env, theme }) => {
  await openWith(page, env, (s, at) => [
    base(s, env.throwaway, 1, at, 'ap1', { kind: 'approval', approvalId: 'ap-e2e', toolUseId: 'tu', surface: 'writes', title: 'Write a file?', summary: 'Write notes.txt in the Bot computer', detail: '{"path":"notes.txt","content":"RAW-DETAIL-MARKER"}', status: 'pending', expiresAt: Date.now() + 3_600_000 }),
  ])
  const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
  await expect(card.getByText('Write notes.txt in the Bot computer')).toBeVisible()
  await expect(card.getByText('RAW-DETAIL-MARKER')).toBeHidden()
  await expect(card.getByRole('button', { name: /^Approve/ })).toBeVisible()
  await expect(card.getByRole('button', { name: /^Not now/ })).toBeVisible()
  await shot(card, 'approval', theme)
  await card.locator('.approval-details > .approval-details-toggle').click() // one Details disclosure holds the raw detail
  await expect(card.getByText('RAW-DETAIL-MARKER')).toBeVisible()
  await shot(card, 'approval-open', theme)
})
