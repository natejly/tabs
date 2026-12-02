import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { bubblesOn } from '../bubbles'
import { expect, test, openBotChat } from '../fixtures'
import { openLibraryFileFull } from '../library'

let undo: (() => Promise<void>) | undefined
test.afterEach(async () => { await undo?.(); undo = undefined })
import { openViewerMenu, viewerMenu } from '../viewerMenu'

const RAISED = 'rgb(243, 241, 236)' // light bubble = --surface-2 (chat-fidelity.css): a Bot reply is not paper any more
const SHOTS = '/Users/natejly/.claude/jobs/89b0183b/tmp'
const SAMPLE = String.raw`# Paper heading

A paragraph with a [link](https://example.com), some ` + '`inline code`' + String.raw` and $x^2$ maths.

$$E=mc^2$$

` + '```js\nconst answer = "forty-two" + 42\n```' + String.raw`

| name | qty |
|:----:|----:|
| a | 1 |

> A quoted line.

` + '```mermaid\ngraph TD\n  A[Start] --> B[End]\n```'

async function openBot(page: Page, name: string) {
  await openBotChat(page, name) // waits for this Bot's own composer (a Main chat is open already, #828)
}

/** WCAG contrast of an element's computed colour against white paper. */
const contrast = (el: Locator) => el.first().evaluate((e) => {
  const lum = (c: string) => {
    const [r, g, b] = (c.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map((v) => { const s = Number(v) / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  return 1.05 / (lum(getComputedStyle(e).color) + 0.05)
})
const bg = (el: Locator) => el.first().evaluate((e) => getComputedStyle(e).backgroundColor)
const WHITE = 'rgb(255, 255, 255)'

const paperChecks = async (md: Locator, theme: string) => {
  const checks: Record<string, Locator> = {
    paragraph: md.locator('> p').first(), heading: md.locator('h1'), link: md.locator('a').first(), inlineCode: md.locator(':not(pre) > code').first(),
    blockquote: md.locator('blockquote'), th: md.locator('th').first(), td: md.locator('td').first(), keyword: md.locator('.hljs-keyword').first(),
    string: md.locator('.hljs-string').first(), katex: md.locator('.katex').first(), lang: md.locator('.codeblock-lang').first(),
  }
  for (const [k, loc] of Object.entries(checks)) expect(await contrast(loc), `${theme} ${k} contrast on white`).toBeGreaterThanOrEqual(4.5)
  const pre = await md.locator('.codeblock').first().evaluate((e) => getComputedStyle(e).backgroundColor)
  const [r, g, b] = pre.match(/\d+/g)!.map(Number)
  expect((r + g + b) / 3, `code block background is light: ${pre}`).toBeGreaterThan(200)
}

mkdirSync(SHOTS, { recursive: true })
test('chat markdown sits on white paper, stays readable, chrome keeps the app theme', async ({ page, env, theme }) => {
  test.skip(theme === 'dark', 'markdown follows the theme now: dark paper in a dark app (feat-full-edge-hover-zone)')
  undo = await bubblesOn(env, page) // the first phase is the bubble; the plain transcript is checked further down
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['md-paper'] = { match: 'md-paper-sample', tool: 'none', input: {}, reply: SAMPLE }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.addInitScript(() => {
      const w = window as any, make = URL.createObjectURL.bind(URL)
      w.__blobs = []
      URL.createObjectURL = (o: Blob | MediaSource) => { if (o instanceof Blob) w.__blobs.push(o); return make(o) }
    })
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBot(page, 'Bot 05')
    const box = page.locator('.composer textarea')
    await box.fill('md-paper-sample')
    await box.press('Enter')
    const a = page.locator('.assistant').filter({ has: page.locator('.md h1') }).first()
    await expect(a.locator('.katex-display').first()).toBeVisible({ timeout: 30_000 })
    await expect(a.locator('.hljs-keyword').first()).toBeVisible()
    await expect(a.locator('.mermaid-img img')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
    const md = a.locator('.md').first()

    // light: the bubble is the raised surface, its .md transparent on it (still paper-coloured text). dark: the bubble is a dark surface (the paper checks run on the bubbles-off transcript below)
    if (theme === 'light') {
      expect(await bg(a)).toBe(RAISED)
      await paperChecks(md, theme)
    } else expect(await bg(a)).not.toBe(WHITE)

    // chrome is not paper
    if (theme === 'dark') {
      expect(await bg(page.locator('body'))).not.toBe(WHITE)
      expect(await bg(page.locator('.composer'))).not.toBe(WHITE)
    }

    // mermaid labels must not be the dark theme's light text
    // CSP blocks fetching the blob: URL, so read the blobs the app created
    const svg = await page.evaluate(async () => (await Promise.all(((window as any).__blobs as Blob[]).map((b) => b.text()))).join('\n'))
    expect(svg).toContain('<svg')
    if (theme === 'light') expect(svg.toLowerCase()).not.toContain('#ececee') // dark chat bubbles draw with the dark tokens on purpose; the paper case is checked below
    await page.screenshot({ path: `${SHOTS}/md-paper-${theme}-chat-bubbles.png` })

    // bubbles off: plain transcript (prose on the panel)
    const put = (s: unknown) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(s) })
    const cur = await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json() as Record<string, unknown>
    try {
      await put({ ...cur, messageBubbles: 'off' })
      await page.reload()
      await page.locator('.rail').waitFor()
      await openBot(page, 'Bot 05')
      const plain = page.locator('.transcript:not(.bubbles) .assistant .md').filter({ has: page.locator('h1') }).first()
      await expect(plain).toBeVisible({ timeout: 30_000 })
      expect(await bg(plain), 'prose sits on the panel, it is not paper (styles.css: .transcript .assistant > .md)').toBe('rgba(0, 0, 0, 0)')
      await expect(plain.locator('.mermaid-img img')).toBeVisible({ timeout: 30_000 }) // shot must not catch 'Drawing diagram…'
      if (theme === 'light') { // the light panel is as good as white: the paper palette must hold on it. Dark prose draws with the dark tokens on purpose.
        await paperChecks(plain, theme)
        const paperSvg = await page.evaluate(async () => { const b = (window as any).__blobs as Blob[]; return b[b.length - 1].text() })
        expect(paperSvg.toLowerCase(), 'light prose diagram uses paper colours').not.toContain('#ececee')
      }
      await page.screenshot({ path: `${SHOTS}/md-paper-${theme}-chat-plain.png` })
    } finally { await put(cur) }

    // bubbles on: the bubble is the raised surface in light, a dark surface in dark
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBot(page, 'Bot 05')
    const bub = page.locator('.transcript.bubbles .bub-agent .assistant').filter({ has: page.locator('.md h1') }).first()
    await expect(bub).toBeVisible({ timeout: 30_000 })
    if (theme === 'light') expect(await bg(bub)).toBe(RAISED)
    else expect(await bg(bub)).not.toBe(WHITE)
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})

test('md file viewer: paper fills the pane, live preview and side by side', async ({ page, env, theme }) => {
  test.skip(theme === 'dark', 'markdown follows the theme now: dark paper in a dark app (feat-full-edge-hover-zone)')
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const agentId = bots.find((x) => x.name === 'Bot 01')!.id
  const name = `paper-${theme}.md`
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: h, body: JSON.stringify({ agentId, name, text: '# Short doc\n\nOne line and `code`.\n' }) })
  await page.addInitScript(() => {
    const w = window as any, make = URL.createObjectURL.bind(URL)
    w.__blobs = []
    URL.createObjectURL = (o: Blob | MediaSource) => { if (o instanceof Blob) w.__blobs.push(o); return make(o) }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  const full = await openLibraryFileFull(page, 'Bot 01', name) // beside the Bot's chat, expanded: the viewer's paper fills the window
  const doc = full.locator('.viewer-doc').first()
  await expect(doc).toBeVisible()
  expect(await bg(doc)).toBe(WHITE)
  await page.screenshot({ path: `${SHOTS}/md-paper-${theme}-fullview-live.png` })
  await viewerMenu(page, full, 'Side by side')
  const prev = full.locator('.editor-prev')
  await expect(prev.locator('.viewer-doc')).toBeVisible()
  expect(await bg(prev.locator('.viewer-doc'))).toBe(WHITE)
  if (theme === 'dark') expect(await bg(full.locator('.editor-src .cm-editor'))).not.toBe(WHITE) // the source pane is not paper
  const fill = await prev.evaluate((p) => { const d = p.querySelector('.viewer-doc')!.getBoundingClientRect(), r = p.getBoundingClientRect(); return r.bottom - d.bottom })
  expect(fill, 'short doc paper reaches the pane bottom').toBeLessThanOrEqual(2)
  await page.screenshot({ path: `${SHOTS}/md-paper-${theme}-fullview-split.png` })
})

test('mermaid redraw after fixing a syntax error still uses paper colours', async ({ page, env, theme }) => {
  test.skip(theme === 'dark', 'markdown follows the theme now: dark paper in a dark app (feat-full-edge-hover-zone)')
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const name = `mmd-${theme}.md`
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bots.find((x) => x.name === 'Bot 01')!.id, name, text: '# T\n\n```mermaid\ngraph TD\n  A --> B\n```\n' }) })
  await page.addInitScript(() => {
    const w = window as any, make = URL.createObjectURL.bind(URL)
    w.__blobs = []
    const err = console.error.bind(console) // mermaid logs the deliberate parse error; the fixture fails on any console error
    console.error = (...a: unknown[]) => { if (!String(a[0]).includes('Parse error')) err(...a) }
    URL.createObjectURL = (o: Blob | MediaSource) => { if (o instanceof Blob) w.__blobs.push(o); return make(o) }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  const full = await openLibraryFileFull(page, 'Bot 01', name) // beside the Bot's chat, expanded: the viewer's paper fills the window
  await viewerMenu(page, full, 'Side by side')
  const prev = full.locator('.editor-prev')
  await expect(prev.locator('.mermaid-img img')).toBeVisible({ timeout: 30_000 })
  const type = async (t: string) => { await full.locator('.editor-src .cm-content').click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.insertText(t) }
  await type('```mermaid\ngraph TD\n  A[[ -->\n```\n')
  await expect(prev.locator('.mermaid-err')).toBeVisible({ timeout: 30_000 })
  await expect(prev.locator('.md > .codeblock'), 'the source fence stays a direct child of .md').toHaveCount(1)
  await type('```mermaid\ngraph TD\n  A[Fixed] --> B[Again]\n```\n')
  await expect(prev.locator('.mermaid-img img')).toBeVisible({ timeout: 30_000 })
  const last = await page.evaluate(async () => { const b = (window as any).__blobs as Blob[]; return b[b.length - 1].text() })
  expect(last).toContain('Fixed')
  expect(last.toLowerCase()).not.toContain('#ececee')
})
