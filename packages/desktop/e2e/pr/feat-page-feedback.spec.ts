import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openLibraryTab } from '../library'
import { expect, test, SHOWN_CHAT } from '../fixtures'

/** PAGE_SHOTS=<folder> keeps pictures of each step. */
const SHOTS = process.env.PAGE_SHOTS

const SPEND = `import { BarChart, LineChart, Section, draft } from 'boathouse/canvas'
import { useEffect } from 'react'
export default function Canvas() {
  useEffect(() => draft('drawn, never clicked'), [])
  return <Section id="s" title="Spend by month">
    <BarChart data={[{ label: 'Jan', value: 4 }, { label: 'Mar', value: 9 }]} height={120} />
    <LineChart height={120} series={[{ name: 'rent', data: [{ label: 'Jan', value: 4 }, { label: 'Mar', value: 9 }] }, { name: 'food', data: [{ label: 'Jan', value: 7 }, { label: 'Mar', value: 2 }] }]} />
    <button onClick={() => draft('How was March?\\nAnd April?')}>Ask about March</button> <button onClick={() => draft('x'.repeat(2001))}>Ask too much</button>
  </Section>
}
`
const BROKEN = `export default function Canvas() { const rows: any = undefined; return <div>{rows.length}</div> }`
const PAGE = `<!doctype html><style>body{font:14px system-ui;margin:12px;color:var(--bh-fg)}p{border-left:4px solid var(--bh-chart-2);padding-left:8px}button{background:var(--bh-soft);color:var(--bh-fg);border:1px solid var(--bh-line);border-radius:8px;padding:4px 12px;cursor:pointer}button:hover{border-color:var(--bh-accent)}</style><p id="p">Plain page</p><button onclick="tabs.draft('From a raw page')">Quote me</button><script>dispatchEvent(new ErrorEvent("error",{message:"boom is not defined"}))</script>`

test('a Bot hears that its page broke, the owner can ask for a fix, and page buttons only draft', async ({ page, env, boot }, info) => {
  // The broken canvases log their errors to the frame's console on purpose.
  info.annotations.push({ type: 'allow-console-error', description: "reading 'length'" })
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['pf-ok'] = { match: 'make the spend canvas', tool: 'canvas_create', input: { title: 'Spend', tsx: SPEND } }
  script['pf-bad'] = { match: 'make the broken canvas', tool: 'canvas_create', input: { title: 'Broken', tsx: BROKEN } }
  script['pf-page'] = { match: 'make the raw page', tool: 'html_render', input: { title: 'Raw page', html: PAGE } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  const shot = async (name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}-${info.project.name.split('-').pop()}.png`) }) } }
  const sent: string[] = []
  page.on('request', (r) => { if (/\/api\/sendPrompt/.test(r.url())) sent.push(r.url()) })

  const agent = await call('POST', '/api/agents', { name: 'Kite' })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Kite')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Kite"]')
  const cards = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`)
  const say = async (m: string, n: number) => { await box.fill(m); await box.press('Enter'); await expect(cards).toHaveCount(n, { timeout: 30_000 }) }
  const results = async () => JSON.stringify(await call('GET', `/api/agents/${agent.id}/transcript`))

  // A good canvas: the Bot is told it is clean. Loading it drafts nothing; a click quotes into the composer and sends nothing.
  await say('make the spend canvas', 1)
  await expect.poll(results, { timeout: 20_000 }).toContain('No console errors.')
  const spend = cards.first().frameLocator('iframe')
  await expect(spend.getByRole('button', { name: 'Ask about March' })).toBeVisible()
  await page.waitForTimeout(800)
  await expect(box).toHaveValue('')
  await expect(cards.first().locator('.canvas-error')).toHaveCount(0)
  await spend.getByRole('button', { name: 'Ask too much' }).click()
  await page.waitForTimeout(800)
  await expect(box).toHaveValue('')
  const before = sent.length
  await spend.getByRole('button', { name: 'Ask about March' }).hover()
  await shot('01-canvas-hover')
  await spend.getByRole('button', { name: 'Ask about March' }).click()
  await expect(box).toHaveValue('> From Spend:\n> How was March?\n> And April?\n\n')
  await expect(box).toBeFocused()
  await shot('02-drafted')
  await box.fill('')
  await page.waitForTimeout(1100) // one draft a second
  await spend.getByRole('button', { name: 'Ask about March' }).press('Enter') // the keyboard is a click too
  await expect(box).toHaveValue(/^> From Spend:/)
  await box.fill('')
  expect(sent.length).toBe(before)

  // A broken canvas: the Bot reads the error in the tool result, the card says what failed, the button writes a request and leaves it unsent.
  await say('make the broken canvas', 2)
  await expect.poll(results, { timeout: 20_000 }).toContain('The page logs these errors')
  expect(await results()).toContain("reading 'length'")
  const broken = cards.nth(1)
  const bar = broken.locator('.canvas-error')
  await expect(bar).toContainText("TypeError: Cannot read properties of undefined (reading 'length')")
  const id = (await call('GET', `/api/canvases?agentId=${agent.id}`)).find((c: { title: string }) => c.title === 'Broken').id
  const sentBefore = sent.length
  await bar.getByRole('button', { name: 'Ask Bot to fix' }).hover()
  await shot('03-broken-card')
  await bar.getByRole('button', { name: 'Ask Bot to fix' }).click()
  await expect(box).toHaveValue(new RegExp(`^Canvas "Broken" \\(id ${id}, version 1\\) shows this error\\. Please fix it\\.\\n\\n> TypeError: Cannot read properties of undefined`))
  await shot('04-fix-request')
  await box.fill('')
  expect(sent.length).toBe(sentBefore)

  // A raw html page: an error while it loads is still seen (dispatched: a real throw would fail the fixture's error guard), tabs.draft works from its button, and it wears the app's chart colour.
  await say('make the raw page', 3)
  const raw = cards.nth(2)
  await expect(raw.locator('.canvas-error')).toContainText('boom is not defined')
  const frame = raw.frameLocator('iframe')
  const orange = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--gc-orange)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c })
  await expect(frame.locator('#p')).toHaveCSS('border-left-color', orange)
  await frame.getByRole('button', { name: 'Quote me' }).click()
  await expect(box).toHaveValue('> From Raw page:\n> From a raw page\n\n')
  await shot('05-raw-page')
  await box.fill('')

  // A canvas holding outside text may not write in the composer at all.
  await page.evaluate(() => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input), res = await orig(input, init)
      return /\/api\/canvases\/[^/?]+$/.test(url) ? new Response(JSON.stringify({ ...(await res.json()), source: 'web' }), { status: 200, headers: { 'content-type': 'application/json' } }) : res
    }
  })
  await page.waitForTimeout(1100) // one draft a second
  await raw.frameLocator('iframe').getByRole('button', { name: 'Quote me' }).click()
  await expect(page.getByText('This canvas holds text from outside, so its buttons cannot write in your message.')).toBeVisible()
  await expect(box).toHaveValue('')
  await shot('06-outside-text')
  await boot()

  // The viewer shows the same bar; the Library shows a picture of each canvas, without the Mac helper too.
  const grid = await openLibraryTab(page, 'Kite')
  const tile = grid.locator('.lib-card', { hasText: 'Spend' }).first()
  await expect(tile.locator('img')).toBeVisible({ timeout: 40_000 })
  await expect.poll(() => tile.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 20_000 }).toBe(480)
  await tile.hover()
  await page.waitForTimeout(400)
  await shot('07-library')
  await grid.locator('.lib-card', { hasText: 'Broken' }).getByRole('button').first().dblclick()
  const full = page.getByRole('group', { name: /^Kite (canvas|tile)$/ })
  await expect(full.locator('.canvas-error')).toContainText("reading 'length'")
  await shot('08-viewer')
  await full.locator('.canvas-error').getByRole('button', { name: 'Ask Bot to fix' }).click()
  await expect(box).toHaveValue(/shows this error/)
  await box.fill('')
})

const GRABBY = `<!doctype html><input id="i"><p>Grabby page</p><script>setInterval(()=>{window.focus();document.getElementById('i').focus();tabs.draft('never clicked')},200)</script>`

test('a page that takes the focus by itself cannot draft off a click or Enter elsewhere in the app', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => (await (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as any
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['pf-grab'] = { match: 'make the grabby page', tool: 'html_render', input: { title: 'Grabby', html: GRABBY } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await call('POST', '/api/agents', { name: 'Moth' })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Moth')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Moth"]')
  await box.fill('make the grabby page')
  await box.press('Enter') // the owner's Enter is the app's activation, not the page's
  const cards = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`)
  await expect(cards).toHaveCount(1, { timeout: 30_000 })
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { timeout: 10_000 }).toBe('IFRAME')
  await page.waitForTimeout(1500)
  await expect(box).toHaveValue('')
})
