import { readFileSync, writeFileSync } from 'node:fs'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'

type Env = { url: string; token: string; app: ElectronApplication; fakeScript: string }

const ALL = '# H1 title\n\n## H2 title\n\n### H3 title\n\n#### H4 title\n\n##### H5 title\n\n###### H6 title\n\nBody paragraph.'
const REPLIES: Record<string, string> = {
  heads: `HEADS intro line.\n\n${ALL}`,
  h1first: `${ALL}\n\nClosing paragraph.`,
  h5first: '##### H5 first\n\nBody under h5.',
  tbl: 'TBL intro.\n\n| Name | Quantity | Status |\n|---|---|---|\n| a | 1 | ok |',
}

async function useScript(env: Env) {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const s = JSON.parse(raw) as Record<string, unknown>
  for (const [k, reply] of Object.entries(REPLIES)) s[`m3-${k}`] = { match: `m3-${k}`, tool: 'none', input: {}, reply }
  writeFileSync(env.fakeScript, JSON.stringify(s))
  return () => writeFileSync(env.fakeScript, raw)
}

async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

async function ask(page: Page, key: string, marker: string): Promise<Locator> {
  const box = page.locator('.composer textarea')
  await box.fill(`m3-${key}`)
  // Enter right after the previous turn can be swallowed while the composer is busy: retry until the draft is taken
  for (let i = 0; i < 20; i++) { await box.press('Enter'); await page.waitForTimeout(400); if ((await box.inputValue()) === '') break }
  const a = page.locator('.assistant').filter({ hasText: marker }).last()
  await expect(a).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
  return a
}

async function resize(env: Env, page: Page, w: number, h: number) {
  await env.app.evaluate(({ BrowserWindow }, [cw, ch]) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!)
  }, [w, h])
  await expect.poll(() => page.evaluate(() => innerWidth), { message: `window is ${w} wide` }).toBe(w)
  await page.waitForTimeout(150)
}

async function shot(testInfo: import('@playwright/test').TestInfo, target: Page | Locator, name: string) {
  const path = testInfo.outputPath(`${name}-${testInfo.project.name}.png`)
  await target.screenshot({ path })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

/** Computed heading facts inside `root` (an element holding a .md with h1..h6), plus WCAG contrast of each against its real paper. */
const headFacts = (root: Locator) => root.evaluate((el) => {
  const lum = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
  const paper = (e: Element) => { for (let n: Element | null = e; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (!/rgba?\(.*,\s*0\)$/.test(bg) && bg !== 'transparent') return bg } return 'rgb(255, 255, 255)' }
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }
  const f: Record<string, { size: number; weight: number; color: string; mt: number; mb: number; contrast: number }> = {}
  const body = el.querySelector('.md p')!
  for (const t of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) {
    const h = el.querySelector(`.md ${t}`)!, cs = getComputedStyle(h)
    f[t] = { size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight), color: cs.color, mt: parseFloat(cs.marginTop), mb: parseFloat(cs.marginBottom), contrast: ratio(cs.color, paper(h)) }
  }
  return { f, body: parseFloat(getComputedStyle(body).fontSize), bodyColor: getComputedStyle(body).color }
})
type Facts = Awaited<ReturnType<typeof headFacts>>

/** `body`: the bubble's paragraphs are 15px; the file viewer inherits the 13px app base, so there h3-h6 sit above body. */
function checkScale(g: Facts, where: string, body?: number, margins = true) {
  const s = (t: string) => g.f[t]!.size
  expect(s('h1'), `${where}: h1 20`).toBe(20)
  expect(s('h2'), `${where}: h2 17`).toBe(17)
  expect(s('h1')).toBeGreaterThan(s('h2'))
  expect(s('h2')).toBeGreaterThan(s('h3'))
  if (body) expect(g.body, `${where}: body ${body}`).toBe(body)
  for (const t of ['h3', 'h4', 'h5', 'h6']) { expect(s(t), `${where}: ${t} is 15`).toBe(15); expect(s(t), `${where}: ${t} not below body`).toBeGreaterThanOrEqual(g.body) }
  for (const t of ['h4', 'h5', 'h6']) {
    expect(g.f[t]!.weight, `${where}: ${t} weight`).toBeGreaterThanOrEqual(600)
    expect(g.f[t]!.color, `${where}: ${t} is the muted colour, not body`).not.toBe(g.bodyColor)
  }
  // no browser-default margins (h5/h6 would be 0.83em/1.67em); not checked in the viewer: the live doc wraps every block in its own .md, so each heading is a first child there
  if (margins) for (const t of ['h3', 'h4', 'h5', 'h6']) { expect(g.f[t]!.mt, `${where}: ${t} margin-top`).toBe(16); expect(g.f[t]!.mb, `${where}: ${t} margin-bottom`).toBe(8) }
  for (const t of ['h4', 'h5', 'h6']) expect(g.f[t]!.contrast, `${where}: ${t} contrast on its paper`).toBeGreaterThanOrEqual(4.5)
}

test('chat bubble: heading scale, equal top and bottom gaps, h4-h6 muted and readable', async ({ page, env }, testInfo) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 12')
    const a = await ask(page, 'heads', 'HEADS intro')
    checkScale(await headFacts(a), 'bubble', 15)
    await shot(testInfo, a, 'bubble-all-headings')
    for (const [k, marker] of [['h1first', 'Closing paragraph.'], ['h5first', 'Body under h5.']] as const) {
      const b = await ask(page, k, marker)
      const g = await b.evaluate((el) => {
        const md = el.querySelector(':scope > .md')!, first = md.firstElementChild!, last = md.lastElementChild!
        const bb = el.getBoundingClientRect(), pad = parseFloat(getComputedStyle(el).paddingTop)
        return { tag: first.tagName, mt: parseFloat(getComputedStyle(first).marginTop), top: first.getBoundingClientRect().top - bb.top, bottom: bb.bottom - last.getBoundingClientRect().bottom, pad }
      })
      expect(g.mt, `${k}: first-child heading ${g.tag} has no top margin`).toBe(0)
      expect(Math.abs(g.top - g.bottom), `${k}: top gap ${g.top} vs bottom gap ${g.bottom}`).toBeLessThanOrEqual(1)
    }
  } finally { restore() }
})

test('file viewer (Files page) and side panel use the same heading scale', async ({ page, env, theme, size }, testInfo) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const name = `m3-${theme}.md`
  const text = `${ALL}\n`
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bots.find((x) => x.name === 'Bot 01')!.id, name, text }) })
  try {
    await resize(env, page, 1280, 840)
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    const tree = page.getByRole('navigation', { name: 'All files' })
    const f = tree.getByRole('button', { name, exact: true })
    if (!(await f.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
    await f.click()
    const full = page.locator('.fullview')
    await full.waitFor()
    await expect(full.locator('.viewer-doc .md h6')).toBeVisible()
    const g = await headFacts(full.locator('.viewer-doc'))
    checkScale(g, 'Files page', undefined, false)
    // headings start the doc: no top gap on the first child
    expect(await full.locator('.viewer-doc .md > :first-child').first().evaluate((e) => getComputedStyle(e).marginTop), 'Files page: first heading margin-top').toBe('0px')
    await shot(testInfo, page, 'viewer-files-page')
    await page.keyboard.press('Escape')

    await openBot(page, 'Bot 01')
    const pane = page.getByRole('complementary', { name: 'Bot panel' })
    if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
    const back = pane.getByRole('button', { name: 'Close', exact: true })
    await back.or(pane.getByRole('tab', { name: 'Library' })).first().waitFor()
    if (!(await back.isVisible())) { await pane.getByRole('tab', { name: 'Library' }).click(); await pane.getByText(name, { exact: true }).first().click() }
    await expect(pane.locator('.viewer-doc .md h6')).toBeVisible()
    checkScale(await headFacts(pane.locator('.viewer-doc')), 'side panel', undefined, false)
    await shot(testInfo, pane, 'side-panel')
    await page.getByRole('button', { name: 'Hide side panel' }).click().catch(() => {})
  } finally { await resize(env, page, size.width, size.height).catch(() => {}) }
})

test('Save table is reachable with a real Tab and visible', async ({ page, env }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 13')
    const a = await ask(page, 'tbl', 'TBL intro')
    const tbl = a.locator('.md-table')
    const btn = tbl.getByRole('button', { name: 'Save table' })
    await tbl.locator('th').first().click() // a click on plain text moves the keyboard start point there
    await page.mouse.move(0, 0) // keyboard only: no hover to lift the opacity
    await page.keyboard.press('Tab')
    await expect(btn).toBeFocused()
    const o = await tbl.evaluate((t) => {
      const b = t.querySelector('button')!.getBoundingClientRect(), s = t.getBoundingClientRect()
      return { opacity: Number(getComputedStyle(t.querySelector('.md-table-actions')!).opacity), inside: b.left >= s.left - 1 && b.right <= s.right + 1 && b.top >= s.top - 1 && b.bottom <= s.bottom + 1 }
    })
    expect(o.opacity, 'focused Save table is visible').toBeGreaterThanOrEqual(0.75)
    expect(o.inside, 'focused Save table sits inside its table block').toBe(true)
  } finally { restore() }
})
