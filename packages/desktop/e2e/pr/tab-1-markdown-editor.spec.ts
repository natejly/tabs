// TAB-4: ghost text in the markdown editor (a CodeMirror field) and the rich composer, against a fake /api/complete.
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, SHOWN_CHAT, setMainSize, test } from '../fixtures'
import { fakeComplete } from '../fakeComplete'
import { openLibraryFile } from '../library'
import { shotPath } from '../shot'

const call = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

async function openEditor(page: import('@playwright/test').Page, name: string) {
  const pane = await openLibraryFile(page, 'Bot 01', name)
  await pane.getByRole('radiogroup', { name: 'Preview or source' }).getByRole('radio', { name: 'Source' }).click() // the markdown source is the CodeMirror editor
  const editor = page.getByLabel(`Edit ${name}`)
  await expect(editor).toBeVisible()
  await editor.click()
  return { pane, editor }
}

// A dirty file would hold the next test's page.reload behind a beforeunload prompt: save before leaving.
test.afterEach(async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+s').catch(() => undefined)
  await page.getByRole('status').filter({ hasText: /Saved/ }).first().waitFor({ timeout: 3000 }).catch(() => undefined)
})

const ghost = (page: import('@playwright/test').Page) => page.locator('.cm-content .ig-ghost').first()
const SENT = 'The quick brown fox jumps'

test('markdown editor: ghost appears, Tab accepts, a word accepts, Esc dismisses and the editor stays', async ({ page, env }) => {
  test.setTimeout(150_000)
  const api = call(env)
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  await api('POST', '/api/files', { agentId: bot.id, name: 'ghost.md', text: '' })
  const fake = await fakeComplete(page, { reply: () => ({ text: ' over the lazy dog' }) })
  await page.reload(); await page.locator('.rail').waitFor()
  const { editor } = await openEditor(page, 'ghost.md')

  await page.keyboard.type(SENT)
  await expect(ghost(page)).toHaveText(' over the lazy dog', { timeout: 5000 })
  const body = fake.bodies[fake.count() - 1]!
  expect(body.surface).toBe('editor'); expect(body.prefix).toBe(SENT); expect(body.path).toBe('ghost.md')

  // typing the start of the ghost trims it with no new request
  const n = fake.count()
  await page.keyboard.type(' ov')
  await expect(ghost(page)).toHaveText('er the lazy dog')
  await page.waitForTimeout(600)
  expect(fake.count()).toBe(n)

  // content attributes
  expect(await editor.getAttribute('writingsuggestions')).toBe('false')
  expect(await editor.getAttribute('autocorrect')).toBe('off')

  // word accept
  await page.keyboard.press('Meta+ArrowRight')
  await expect(editor).toContainText(`${SENT} over `)
  await expect(ghost(page)).toHaveText('the lazy dog')

  // Esc dismisses and the editor stays open
  await page.keyboard.press('Escape')
  await expect(ghost(page)).toHaveCount(0)
  await expect(editor).toBeVisible()

  // trigger, then Tab accepts the rest exactly
  await page.keyboard.press('Alt+Backslash')
  await expect(ghost(page)).toBeVisible({ timeout: 5000 })
  const shown = await ghost(page).textContent()
  await page.keyboard.press('Tab')
  await expect(ghost(page)).toHaveCount(0)
  expect(await editor.textContent()).toBe(`${SENT} over ${shown}`)
})

test('markdown editor: a list item takes Tab to accept with a ghost and to indent without one', async ({ page, env }) => {
  test.setTimeout(150_000)
  const api = call(env)
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  await api('POST', '/api/files', { agentId: bot.id, name: 'list.md', text: '' })
  let on = true
  await fakeComplete(page, { reply: () => (on ? { text: ' and more' } : { status: 204 }) })
  await page.reload(); await page.locator('.rail').waitFor()
  const { editor } = await openEditor(page, 'list.md')
  await page.keyboard.type('- first item here')
  await expect(ghost(page)).toHaveText(' and more', { timeout: 5000 })
  await page.keyboard.press('Tab')
  await expect(editor).toContainText('- first item here and more')
  expect(await editor.textContent()).not.toMatch(/^ {2}- /)
  // no ghost: Tab still indents the list item
  on = false
  await page.keyboard.type('!')
  await page.waitForTimeout(700)
  await expect(ghost(page)).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await editor.textContent())!.startsWith('  - ') || (await editor.textContent())!.startsWith('\t')).toBe(true)
})

test('markdown editor: a 429 shows no ghost and no error text', async ({ page, env }) => {
  test.setTimeout(150_000)
  const api = call(env)
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  await api('POST', '/api/files', { agentId: bot.id, name: 'paused.md', text: '' })
  const fake = await fakeComplete(page, { reply: () => ({ status: 429, paused: 'cap' }) })
  await page.reload(); await page.locator('.rail').waitFor()
  const { pane } = await openEditor(page, 'paused.md')
  await page.keyboard.type(SENT)
  await expect.poll(() => fake.count(), { timeout: 5000 }).toBe(1)
  await page.waitForTimeout(400)
  await expect(ghost(page)).toHaveCount(0)
  await expect(pane.getByText(/error|failed|paused|limit/i)).toHaveCount(0)
  await page.keyboard.type(' more words here'); await page.waitForTimeout(600)
  expect(fake.count()).toBe(1) // the surface stays paused: no automatic request
})

test('markdown editor: the caret line and the lines above do not move while a 3-line ghost shows', async ({ page, env }) => {
  test.setTimeout(150_000)
  const api = call(env)
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  const long = 'word '.repeat(60).trim()
  await api('POST', '/api/files', { agentId: bot.id, name: 'move.md', text: `above line\n${long}\nbelow line\n` })
  await fakeComplete(page, { reply: () => ({ text: ' tail one\nsecond ghost line\nthird ghost line' }) })
  await page.reload(); await page.locator('.rail').waitFor()
  const { editor } = await openEditor(page, 'move.md')
  const tops = () => page.evaluate(() => [...document.querySelectorAll('.cm-line')].map((l) => Math.round(l.getBoundingClientRect().top)))
  const lineIdx = 1
  const caretLine = page.locator('.cm-line').nth(1)
  const box = (await caretLine.boundingBox())!
  await page.mouse.click(box.x + box.width - 3, box.y + box.height - 4) // past the last visual row's text: the caret lands at the end of the logical line
  const before = await tops()
  await page.keyboard.type('x'); await page.keyboard.press('Backspace') // a change makes the request
  await expect(ghost(page)).toBeVisible({ timeout: 5000 })
  const after = await tops()
  expect(after[0]).toBe(before[0]) // above
  expect(after[lineIdx]).toBe(before[lineIdx]) // the caret line's top
  expect(after[lineIdx + 1]!).toBeGreaterThan(before[lineIdx + 1]!) // below is pushed down, not covered
  await expect(editor).toBeVisible()
})

test('markdown editor at the smallest window (760x480): a wrapped 2-line ghost starts at the same x as the text; screenshot', async ({ page, env }) => {
  test.setTimeout(150_000)
  const theme = test.info().project.name.replace(/^small-/, '')
  const api = call(env)
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  await api('POST', '/api/files', { agentId: bot.id, name: `wrap-${theme}.md`, text: '' })
  await fakeComplete(page, { reply: () => ({ text: ' and then some more words to wrap the line\nsecond ghost line' }) })
  await page.reload(); await page.locator('.rail').waitFor()
  await setMainSize(env.app, page, 760, 480)
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([760, 480])
  await openEditor(page, `wrap-${theme}.md`)
  await page.keyboard.type(SENT)
  await expect(page.locator('.cm-content .ig-ghost-block')).toBeVisible({ timeout: 5000 })
  const r = await page.evaluate(() => {
    const line = document.querySelector('.cm-content .cm-line') as HTMLElement
    const pad = parseFloat(getComputedStyle(line).paddingLeft)
    const textLeft = line.getBoundingClientRect().left + pad
    const block = document.querySelector('.cm-content .ig-ghost-block') as HTMLElement
    const first = block.firstElementChild as HTMLElement
    const range = document.createRange(); range.selectNodeContents(first)
    const content = document.querySelector('.cm-content') as HTMLElement
    return { textLeft, pad, secondLeft: range.getBoundingClientRect().left, contentLeft: content.getBoundingClientRect().left }
  })
  expect(r.pad).toBeGreaterThan(0)
  expect(Math.abs(r.secondLeft - r.textLeft)).toBeLessThan(0.5) // line 2 starts where line 1's text does
  expect(r.secondLeft).toBeGreaterThan(r.contentLeft + 2) // not flush against the editor's edge
  await page.screenshot({ path: shotPath('TAB-4', `ghost-wrap2-${theme}-760x480.png`) })
})

test('ghost colour is the --text-3 token at full opacity (project theme); screenshot', async ({ page, env }) => {
      const theme = test.info().project.name.replace(/^small-/, '')
      test.setTimeout(150_000)
      const api = call(env)
      const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
      await api('POST', '/api/files', { agentId: bot.id, name: `colour-${theme}.md`, text: '' })
      await fakeComplete(page, { reply: () => ({ text: ' over the lazy dog' }) })
      await page.reload(); await page.locator('.rail').waitFor()
      await openEditor(page, `colour-${theme}.md`)
      await page.keyboard.type(SENT)
      await expect(ghost(page)).toBeVisible({ timeout: 5000 })
      const r = await page.evaluate(() => {
        const g = document.querySelector('.cm-content .ig-ghost') as HTMLElement
        const probe = document.createElement('span'); probe.style.color = 'var(--text-3)'; document.body.appendChild(probe)
        const want = getComputedStyle(probe).color; probe.remove()
        return { color: getComputedStyle(g).color, want, opacity: getComputedStyle(g).opacity, hidden: g.getAttribute('aria-hidden') }
      })
      expect(r.color).toBe(r.want); expect(r.opacity).toBe('1'); expect(r.hidden).toBe('true')
      await page.screenshot({ path: shotPath('TAB-4', `ghost-${theme}.png`) })
})

test('rich composer: ghost after 12 characters; Esc dismisses it and does not interrupt', async ({ page, env }) => {
  test.setTimeout(150_000)
  const api = call(env)
  await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), richComposer: true })
  const theme = test.info().project.name.replace(/^small-/, '')
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'stop-reply': { match: 'stop reply hold', tool: 'calendar_list', input: {}, reply: 'held reply', holdMs: 60_000 }, ...JSON.parse(before) }, null, 2))
  try {
    let armed = false
    const fake = await fakeComplete(page, { reply: () => (armed ? { text: ' and then some\nsecond ghost line\nthird ghost line' } : { status: 204 }) })
    const interrupts: string[] = []
    page.on('request', (r) => { if (/\/api\/interrupt$/.test(r.url()) && r.method() === 'POST') interrupts.push(r.url()) })
    await page.reload(); await page.locator('.rail').waitFor()
    // openBotChat waits for a plain textarea, which the rich box lacks. Same steps: a Bot already open as a tab (the earlier tests) lists under another label, so the first row is taken.
    const box = page.locator(`${SHOWN_CHAT} .composer .rich-field .cm-content`).first()
    await expect(async () => {
      await page.keyboard.press('Escape')
      await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 01')
      const row = page.locator('.palette').getByRole('option').filter({ hasText: /^[\sz]*Bot 01(?![0-9])/ }).filter({ hasNotText: /Main chat|^Ask / }).first()
      if (await row.waitFor({ timeout: 4000 }).then(() => true, () => false)) await row.click(); else await page.keyboard.press('Enter')
      await expect(box).toBeVisible({ timeout: 4000 }) // fails, never skips: the rich composer must be on
    }).toPass({ timeout: 30_000 })
    const ghosts = page.locator(`${SHOWN_CHAT} .composer .cm-content .ig-ghost`)

    await box.click()
    await page.keyboard.type('short')
    await page.waitForTimeout(600)
    expect(fake.count()).toBe(0) // under 12 characters: no request

    // a running turn: send the held prompt, wait until it really runs
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('stop reply hold'); await expect(box).toHaveText('stop reply hold')
    // Enter is sent until the box has taken it (a press that lands while the editor is still settling is lost), then the run is awaited.
    await expect(async () => {
      if ((await box.innerText()).includes('stop reply hold')) await page.keyboard.press('Enter')
      await expect(box).not.toContainText('stop reply hold', { timeout: 3000 })
    }).toPass({ timeout: 30_000 })
    const row = page.locator(SHOWN_CHAT).getByRole('status', { name: 'Working' })
    await expect(row).toBeVisible({ timeout: 30_000 }); await page.waitForTimeout(1500) // a run exists: an interrupt sent while only sending is dropped

    // while it runs, type a draft: a 3-line ghost shows
    armed = true
    await box.click()
    await page.keyboard.type('a draft that is long enough')
    await expect(ghosts.first()).toBeVisible({ timeout: 5000 })
    await expect(page.locator(`${SHOWN_CHAT} .composer .cm-content .cm-line`).first()).toContainText('a draft that is long enough')
    await page.screenshot({ path: shotPath('TAB-4', `composer-ghost3-running-${theme}-900x600.png`) })

    // the app's smallest window (760x480): the 3-line ghost still shows, then back to the project size
    await setMainSize(env.app, page, 760, 480)
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([760, 480])
    await expect(ghosts.first()).toBeVisible()
    // no ghost row is cut at the composer's scroll box: every drawn ghost piece ends inside it
    await expect.poll(() => page.evaluate((sel) => {
      const scroller = document.querySelector(`${sel} .composer .cm-scroller`)!.getBoundingClientRect()
      const pieces = [...document.querySelectorAll(`${sel} .composer .ig-ghost:not(.ig-ghost-block), ${sel} .composer .ig-ghost-block > div`)] as HTMLElement[]
      const over = pieces.filter((p) => p.style.display !== 'none').map((p) => { const r = p.getClientRects(); return r.length ? r[r.length - 1].bottom - scroller.bottom : 0 }).filter((d) => d > 0.5)
      return over.length
    }, SHOWN_CHAT)).toBe(0)
    // Cost of the clip step while typing through the 3-line ghost, glass on: the time spent in the ghost pieces' getClientRects (each forces layout) until two frames later.
    await page.evaluate(() => {
      document.documentElement.classList.add('glass')
      const w = window as unknown as { __igMs: number; __igRaw: number; __igOrig?: typeof Element.prototype.getClientRects }
      w.__igMs = 0; w.__igRaw = 0; w.__igOrig = Element.prototype.getClientRects
      Element.prototype.getClientRects = function (this: Element) {
        if (!this.classList.contains('ig-ghost') && !this.parentElement?.classList.contains('ig-ghost-block')) return w.__igOrig!.call(this)
        const t0 = performance.now(); void document.body.offsetHeight; const t1 = performance.now(); const r = w.__igOrig!.call(this); const t2 = performance.now(); w.__igMs += t2 - t0; w.__igRaw += t2 - t1; return r
      }
    })
    const ms: number[] = []; const raw: number[] = []
    for (const ch of ' and then') {
      await page.evaluate(() => { const w = window as unknown as { __igMs: number; __igRaw: number }; w.__igMs = 0; w.__igRaw = 0 })
      await page.keyboard.type(ch)
      const [a, b] = await page.evaluate(() => new Promise<number[]>((res) => requestAnimationFrame(() => requestAnimationFrame(() => { const w = window as unknown as { __igMs: number; __igRaw: number }; res([w.__igMs, w.__igRaw]) }))))
      ms.push(a!); raw.push(b!)
    }
    await page.evaluate(() => { const w = window as unknown as { __igOrig: typeof Element.prototype.getClientRects }; Element.prototype.getClientRects = w.__igOrig; document.documentElement.classList.remove('glass') })
    const stat = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { median: s[Math.floor(s.length / 2)]!, p95: s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]! } }
    // `total` includes the layout the read forces (CodeMirror's own measure and the frame need that layout anyway); `own` is the rects reads on a clean layout, the clip step's own cost.
    const total = stat(ms), own = stat(raw)
    console.log(`TAB-4 clipGhost while typing (760x480, glass, ${ms.length} keys): total median ${total.median.toFixed(2)} p95 ${total.p95.toFixed(2)} ms; own median ${own.median.toFixed(2)} p95 ${own.p95.toFixed(2)} ms; own all ${raw.map((m) => m.toFixed(2)).join(' ')}`)
    console.log('DBG', await page.evaluate((sel) => document.querySelector(`${sel} .composer .cm-content`)?.innerHTML.slice(0, 600), SHOWN_CHAT))
    expect(own.p95).toBeLessThan(4)
    await expect(ghosts.first()).toBeVisible()
    await page.screenshot({ path: shotPath('TAB-4', `composer-ghost3-running-${theme}-760x480.png`) })
    await setMainSize(env.app, page, 900, 600)
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([900, 600])
    await expect(ghosts.first()).toBeVisible()

    // Esc with a ghost showing dismisses it and sends no interrupt; the turn keeps running
    await page.keyboard.press('Escape')
    await expect(ghosts).toHaveCount(0)
    await page.waitForTimeout(800)
    expect(interrupts).toEqual([])
    await expect(row).toBeVisible()
    await expect(box).toBeFocused()
    await page.screenshot({ path: shotPath('TAB-4', `composer-dismissed-running-${theme}-900x600.png`) })

    // the same Esc without a ghost does interrupt: proves the assertion above can fail
    const req = page.waitForRequest((r) => /\/api\/interrupt$/.test(r.url()) && r.method() === 'POST', { timeout: 5000 })
    await page.keyboard.press('Escape')
    await req
    expect(interrupts.length).toBe(1)
  } finally { writeFileSync(env.fakeScript, before) }
})
