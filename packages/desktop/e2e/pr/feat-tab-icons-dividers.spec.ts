import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { openLibraryFile, openLibraryTab } from '../library'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// Tab strip: file tabs get a typed badge, chips are wider (200px), and a divider sits between idle chips only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/tab-icons-dividers'
mkdirSync(SHOTS, { recursive: true })
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Fixture</title><body>x') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

{
  test('typed file badges, wider chips, dividers', async ({ page, env, boot }, testInfo) => {
    const call = async (path: string, body: unknown) => (await fetch(env.url + path, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>
    const bot = await call('/api/agents', { name: 'Badge Bot' })
    await call('/api/files', { agentId: bot.id, name: 'budget.csv', text: 'a,b\n1,2\n' })
    await boot()
    await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
    await page.getByTestId('new-tab-btn').click()
    await gotoUrl(page, `http://127.0.0.1:${port}/`)
    const lib = await openLibraryTab(page, 'Badge Bot')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const pdf = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF')
    await lib.getByLabel("Choose files to add to Badge Bot's library", { exact: true }).setInputFiles([{ name: 'AI_reshaping_the_future_of_programming_notes.pdf', mimeType: 'application/pdf', buffer: pdf }, { name: 'photo.png', mimeType: 'image/png', buffer: png }])
    for (const name of ['AI_reshaping_the_future_of_programming_notes.pdf', 'budget.csv', 'photo.png']) await openLibraryFile(page, 'Badge Bot', name)
    const chips = page.locator('.top-rail .bs-tab')
    await expect(chips.first()).toBeVisible()
    const n = await chips.count()
    await expect(page.locator('.bs-ft[data-ft="pdf"]')).toHaveText('PDF')
    await expect(page.locator('.bs-ft[data-ft="csv"]')).toBeVisible()
    await expect(page.locator('.bs-ft[data-ft="png"]')).toBeVisible()
    for (let i = 0; i < n; i++) expect((await chips.nth(i).boundingBox())!.width).toBeGreaterThanOrEqual(128)
    expect(await chips.first().evaluate((el) => getComputedStyle(el).maxWidth)).toBe('200px') // was 160: chips shrink toward 128 as tabs are added, never past it
    const fade = await page.locator('.top-rail .bs-tab').evaluateAll((els) => els.map((el) => { const t = el.querySelector('.bs-title')!, c = getComputedStyle(t); return { name: t.textContent ?? '', oe: c.textOverflow, m: c.maskImage || c.webkitMaskImage || 'none' } }))
    for (const f of fade) expect(f.oe).not.toBe('ellipsis')
    expect(fade.find((f) => f.name.startsWith('AI_'))!.m).toContain('linear-gradient') // cut: fades
    expect(fade.find((f) => f.name === 'photo.png')!.m).toBe('none') // fits: crisp
    // dividers: visible after an idle chip, hidden next to the active one and on the last
    const after = (i: number) => chips.nth(i).evaluate((el) => { const s = getComputedStyle(el, '::after'); return { op: +s.opacity, w: s.width, h: parseFloat(s.height) / el.getBoundingClientRect().height } })
    const active = await chips.evaluateAll((els) => els.findIndex((e) => e.classList.contains('on')))
    const info = await Promise.all(Array.from({ length: n }, (_, i) => i).map(after))
    for (let i = 0; i < n; i++) {
      if (i === active) continue // the active tab's ::after is its foot flare, not a divider
      const hidden = i === active || i === active - 1 || i === n - 1
      expect(info[i]!.op, `divider ${i}`).toBe(hidden ? 0 : 1)
    }
    await page.mouse.move(0, 400)
    await page.locator('.top-rail').screenshot({ path: `${SHOTS}/${testInfo.project.name}.png` })
  })
}
