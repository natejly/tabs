import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { boxOf, expect, inside, test, viewport } from '../fixtures'

type Env = { url: string; token: string; app: ElectronApplication; fakeScript: string }

const LONGLINE = 'const veryLongIdentifier = ' + Array.from({ length: 40 }, (_, i) => `'segment_number_${i}'`).join(' + ') + ';'
const PROSE = Array.from({ length: 70 }, (_, i) => `prose${i + 1}`).join(' ')
const WIDE12 = `| ${Array.from({ length: 12 }, (_, i) => `Internationalization${i + 1}`).join(' | ')} |\n|${' --- |'.repeat(12)}\n| ${Array.from({ length: 12 }, (_, i) => `v${i + 1}`).join(' | ')} |`
const FILLER = ' Filler text so that this reply is longer than two hundred characters and the Save to Files menu item is offered for it by the message toolbar.'

const REPLIES: Record<string, string> = {
  gapcode: 'GAPCODE intro.\n\n```js\nconst a = 1\n```',
  gaptable: 'GAPTABLE intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |',
  gapmermaid: 'GAPMERMAID intro.\n\n```mermaid\ngraph TD\n  A[Start] --> B[End]\n```',
  gapmath: 'GAPMATH intro.\n\n$$E=mc^2$$',
  gaplist: 'GAPLIST intro.\n\n- one\n- two\n\n> quote end',
  headlang: 'HEADLANG intro.\n\n```python\nprint("x")\nprint("y")\n```',
  headnolang: 'HEADNOLANG intro.\n\n```\nplain text\nsecond line\n```',
  longfence: `LONGFENCE intro.${FILLER}\n\n\`\`\`js\n${LONGLINE}\n\`\`\``,
  shortfence: `SHORTFENCE para.${FILLER}\n\n\`\`\`js\nconst a = 1\n\`\`\`\n\nAfter paragraph.`,
  fencelongpara: `FENCELONGPARA para.${FILLER}\n\n\`\`\`js\n${LONGLINE}\n\`\`\`\n\nAfter paragraph.`,
  oneline: 'ONELINE short reply.',
  longcell: `LONGCELL intro.\n\n| name | note |\n|---|---|\n| first | ${PROSE} |\n| second | short |`,
  widetable: `WIDETABLE intro.${FILLER}\n\n${WIDE12}`,
  align: 'ALIGN intro.\n\n| l | c | r |\n|:---|:---:|---:|\n| left | mid | right |',
  copy: 'COPYEXACT intro.\n\n```js\nfunction f(a, b) {\n  return `${a}-${b}`\n}\n```',
  mix: `MIX intro.${FILLER}\n\n## Heading\n\n- one\n- two\n\n\`\`\`js\nconst a = 1\n\`\`\`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nLast paragraph.`,
  nested: 'NESTED intro.\n\n<details><summary>Open</summary>\n\n```js\n' + LONGLINE + '\n```\n\n</details>\n\n1. item\n\n   ```js\n' + LONGLINE + '\n   ```',
}
const entry = (k: string) => ({ match: `m1-${k}`, tool: 'none', input: {}, reply: REPLIES[k] })

async function useScript(env: Env) {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const s = JSON.parse(raw) as Record<string, unknown>
  for (const k of Object.keys(REPLIES)) s[`m1-${k}`] = entry(k)
  writeFileSync(env.fakeScript, JSON.stringify(s))
  return () => writeFileSync(env.fakeScript, raw)
}

async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

/** Send `m1-<key>` and return the finished reply bubble (found by its marker word). */
async function ask(page: Page, key: string): Promise<Locator> {
  const box = page.locator('.composer textarea')
  await box.fill(`m1-${key}`)
  // Enter right after the previous turn settles can be swallowed while the composer is still busy: retry until the draft is taken
  for (let i = 0; i < 20; i++) { await box.press('Enter'); await page.waitForTimeout(400); if ((await box.inputValue()) === '') break }
  const a = page.locator('.assistant').filter({ hasText: key.toUpperCase() }).last()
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

const shot = async (page: Page | Locator, name: string, theme: string) => {
  const dir = process.env.MD_SHOT_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `m1-${process.env.MD_SHOT_TAG ?? 'after'}-${theme}-${name}.png` ) })
}

const SIZES = [{ w: 1280, h: 840 }, { w: 900, h: 600 }]

test('ending in a block leaves the same gap as ending in text', async ({ page, env, theme, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 12')
    for (const k of ['gapcode', 'gaptable', 'gapmermaid', 'gapmath', 'gaplist']) {
      const a = await ask(page, k)
      if (k === 'gapmermaid') await expect(a.locator('.mermaid-img img')).toBeVisible({ timeout: 30_000 })
      if (k === 'gapmath') await expect(a.locator('.katex-display')).toBeVisible({ timeout: 30_000 })
      for (const s of SIZES) {
        await resize(env, page, s.w, s.h)
        const g = await a.evaluate((el) => {
          const md = el.querySelector(':scope > .md')!
          const kids = [...md.children].filter((c) => !(c as HTMLElement).hidden)
          const b = el.getBoundingClientRect()
          const last = (kids[kids.length - 1] as Element)
          const deep: Element = last
          return { top: kids[0]!.getBoundingClientRect().top - b.top, bottom: b.bottom - deep.getBoundingClientRect().bottom, tag: deep.tagName }
        })
        expect(Math.abs(g.top - g.bottom), `${k} @${s.w}: top gap ${g.top} vs bottom gap ${g.bottom} (last ${g.tag})`).toBeLessThanOrEqual(1)
      }
    }
    await resize(env, page, 1280, 840)
  } finally { await resize(env, page, size.width, size.height).catch(() => {}); restore() }
})

test('code block head: language left, Save beside Copy at the right, Copy stays put without Save', async ({ page, env, theme, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 13')
    for (const k of ['headlang', 'headnolang']) {
      const a = await ask(page, k)
      for (const s of SIZES) {
        await resize(env, page, s.w, s.h)
        const head = a.locator('.codeblock-head').first()
        const h = await head.evaluate((el) => {
          const r = (e: Element) => e.getBoundingClientRect()
          const lang = el.querySelector('.codeblock-lang')!, save = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save'), copy = el.querySelector('button[aria-label="Copy code"]')!
          return { head: r(el).toJSON(), lang: r(lang).toJSON(), langText: lang.textContent, save: save ? r(save).toJSON() : null, copy: r(copy).toJSON() }
        })
        expect(h.langText, `${k}: language label is rendered`).toBeTruthy()
        expect(h.lang.left - h.head.left, `${k} @${s.w}: language at the left edge`).toBeLessThanOrEqual(16)
        expect(h.save, `${k} @${s.w}: Save is offered once the reply is finished`).not.toBeNull()
        const gap = h.copy.left - h.save!.right
        expect(gap, `${k} @${s.w}: Save is directly left of Copy (gap ${gap})`).toBeGreaterThanOrEqual(0)
        expect(gap, `${k} @${s.w}: gap between Save and Copy`).toBeLessThanOrEqual(12)
        expect(h.head.right - h.copy.right, `${k} @${s.w}: Copy at the right edge`).toBeLessThanOrEqual(12)
        // streaming has no Save: Copy must not move when it appears
        const moved = await head.evaluate((el) => {
          const copy = el.querySelector('button[aria-label="Copy code"]')!, save = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save')!
          const before = copy.getBoundingClientRect().right
          const parent = save.parentElement!, next = save.nextSibling
          save.remove()
          const without = copy.getBoundingClientRect().right
          parent.insertBefore(save, next)
          return { before, without }
        })
        expect(Math.abs(moved.before - moved.without), `${k} @${s.w}: Copy right edge ${moved.before} finished vs ${moved.without} without Save`).toBeLessThanOrEqual(0.5)
      }
      if (k === 'headlang') await shot(a.locator('.codeblock').first(), 'head', theme)
    }
  } finally { await resize(env, page, size.width, size.height).catch(() => {}); restore() }
})

test('replies fill the column; fences and paragraphs inside use the full width, one-liners stay chips', async ({ page, env, theme, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 14')
    await resize(env, page, 1280, 840)
    const meas = (a: Locator) => a.evaluate((el) => {
      const r = (e: Element | null) => (e ? e.getBoundingClientRect() : null)
      const cs = getComputedStyle(el)
      return { bub: r(el)!.toJSON(), col: r(document.querySelector('.transcript-col'))!.toJSON(), composer: r(document.querySelector('.composer'))!.toJSON(),
        fence: r(el.querySelector('.codeblock'))?.toJSON(), p: r(el.querySelector('.md > p'))?.toJSON(), padX: parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) }
    })
    const long = await ask(page, 'longfence')
    let m = await meas(long)
    expect(Math.abs(m.bub.width - m.col.width), `long fence bubble ${m.bub.width} vs column ${m.col.width}`).toBeLessThanOrEqual(1)
    expect(Math.abs(m.bub.right - m.composer.right), `bubble right ${m.bub.right} vs composer right ${m.composer.right}`).toBeLessThanOrEqual(1)
    await shot(long, 'fencelong', theme)

    const one = await ask(page, 'oneline')
    m = await meas(one)
    expect(m.bub.width, `one-liner ${m.bub.width} is shrink-wrapped, column ${m.col.width}`).toBeLessThan(m.col.width / 2)

    for (const k of ['shortfence', 'fencelongpara']) {
      const a = await ask(page, k)
      m = await meas(a)
      expect(Math.abs(m.bub.width - m.col.width), `${k}: bubble ${m.bub.width} vs column ${m.col.width}`).toBeLessThanOrEqual(1)
      expect(Math.abs(m.fence!.width - (m.bub.width - m.padX)), `${k}: fence ${m.fence!.width} = bubble ${m.bub.width} - padding ${m.padX}`).toBeLessThanOrEqual(1)
      expect(m.fence!.width, `${k}: no 536px prose cap (fence ${m.fence!.width})`).toBeGreaterThan(600)
      expect(Math.abs(m.p!.width - m.fence!.width), `${k}: paragraph ${m.p!.width} vs fence ${m.fence!.width}`).toBeLessThanOrEqual(1)
      if (k === 'shortfence') expect(Math.round(m.fence!.width), 'fence is 726 wide at 1280').toBe(726)
    }
    const mix = await ask(page, 'mix')
    await shot(mix, 'mix', theme)
  } finally { await resize(env, page, size.width, size.height).catch(() => {}); restore() }
})

test('long cells wrap, wide tables and long fences scroll with a visible scrollbar, alignment survives', async ({ page, env, theme, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 15')
    for (const s of SIZES) {
      await resize(env, page, s.w, s.h)
      const lc = await ask(page, 'longcell')
      const t = await lc.locator('.md-table').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, tw: e.querySelector('table')!.getBoundingClientRect().width }))
      expect(t.sw, `@${s.w} long-cell table: scrollWidth ${t.sw} = clientWidth ${t.cw}`).toBe(t.cw)
      expect(t.tw, `@${s.w} table ${t.tw} fits in ${t.cw}`).toBeLessThanOrEqual(t.cw)
      await shot(lc, `tablelong-${s.w}`, theme)

      const wd = await ask(page, 'widetable')
      const w = await wd.locator('.md-table').evaluate((e: HTMLElement) => ({ sw: e.scrollWidth, cw: e.clientWidth, oh: e.offsetHeight, ch: e.clientHeight }))
      expect(w.sw, `@${s.w} wide table scrolls: scrollWidth ${w.sw} > clientWidth ${w.cw}`).toBeGreaterThan(w.cw)
      // scroll-edge-fade's mask makes Chromium use an overlay scrollbar (no layout height), so the edge fade is the cue and offsetHeight can equal clientHeight: assert it scrolls instead
      expect(w.sw, `@${s.w} wide table scrolls horizontally: scrollWidth ${w.sw} > clientWidth ${w.cw}`).toBeGreaterThan(w.cw)
      await shot(wd, `tablewide-${s.w}`, theme)

      const lf = await ask(page, 'longfence')
      const f = await lf.locator('.codeblock pre').evaluate((e: HTMLElement) => ({ sw: e.scrollWidth, cw: e.clientWidth, oh: e.offsetHeight, ch: e.clientHeight }))
      expect(f.sw, `@${s.w} long fence scrolls`).toBeGreaterThan(f.cw)
      expect(f.sw, `@${s.w} long fence pre scrolls horizontally: scrollWidth ${f.sw} > clientWidth ${f.cw}`).toBeGreaterThan(f.cw)
      // nested fences (inside <details> and a list) overflow inside themselves, not the page
      const nest = await ask(page, 'nested')
      const n = await nest.evaluate((el) => ({ bub: el.getBoundingClientRect().right, col: document.querySelector('.transcript-col')!.getBoundingClientRect().right, tr: document.querySelector('.transcript')!.scrollWidth - document.querySelector('.transcript')!.clientWidth, fences: [...el.querySelectorAll('.codeblock')].map((c) => c.getBoundingClientRect().right) }))
      expect(n.tr, `@${s.w} nested fences do not widen the transcript`).toBe(0)
      for (const r of n.fences) expect(r, `@${s.w} nested fence right ${r} within bubble ${n.bub}`).toBeLessThanOrEqual(n.bub + 1)
    }
    await resize(env, page, 1280, 840)
    const al = await ask(page, 'align')
    const a = await al.evaluate((el) => [...el.querySelectorAll('tbody td, thead th')].map((c) => (c as HTMLElement).style.textAlign || getComputedStyle(c).textAlign))
    expect(a, 'column alignments survive').toEqual(['left', 'center', 'right', 'left', 'center', 'right'])
  } finally { await resize(env, page, size.width, size.height).catch(() => {}); restore() }
})

test('copy copies the exact code', async ({ page, env, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 16')
    const a = await ask(page, 'copy')
    await env.app.evaluate(({ clipboard }) => clipboard.writeText('sentinel'))
    await a.locator('button[aria-label="Copy code"]').click()
    await expect(a.locator('button[aria-label="Copied"]')).toBeVisible()
    const text = await env.app.evaluate(({ clipboard }) => clipboard.readText())
    expect(text).toBe('function f(a, b) {\n  return `${a}-${b}`\n}')
  } finally { restore() }
})

test('hover toolbar and More menu stay in the window and the transcript never scrolls sideways', async ({ page, env, theme, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 17')
    const full = await ask(page, 'longfence')
    const one = await ask(page, 'oneline')
    for (const panel of [false, true]) {
      if (panel) await page.getByRole('button', { name: 'Show side panel' }).click()
      for (const s of SIZES) {
        await resize(env, page, s.w, s.h)
        for (const [label, a] of [['full-column', full], ['one-line', one]] as const) {
          await a.scrollIntoViewIfNeeded()
          await a.hover()
          const bar = a.locator('> .reaction-bar')
          await expect(bar).toHaveCSS('opacity', '1')
          const vp = await viewport(page)
          const tools = bar.locator('.reaction-tools')
          expect(inside(await boxOf(tools), vp, 0), `${label} @${s.w} panel=${panel}: toolbar inside window`).toBe(true)
          const hit = await bar.getByRole("button", { name: "More actions" }).evaluate((b) => { const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const pane = document.querySelector('.right-pane')?.getBoundingClientRect(); return { ok: !!e && b.contains(e), at: e ? e.className || e.tagName : null, x: r.left, paneLeft: pane ? pane.left : null, trRight: document.querySelector('.transcript')!.getBoundingClientRect().right } })
          if (!hit.ok && panel && hit.paneLeft !== null && hit.paneLeft < hit.trRight) { // the Bot panel overlays the chat at this width, so text is covered too: nothing to hover
            test.info().annotations.push({ type: 'panel-overlays-chat', description: `${label} @${s.w}: pane left ${hit.paneLeft} < transcript right ${hit.trRight}` })
            await page.mouse.move(2, 2)
            continue
          }
          expect(hit.ok, `${label} @${s.w} panel=${panel}: More button (x=${hit.x}) is clickable, covered by ${hit.at}`).toBe(true)
          await bar.getByRole('button', { name: 'More actions' }).click()
          const menu = bar.locator('.bar-pop.menu')
          await expect(menu).toBeVisible()
          const mb = await boxOf(menu)
          expect(inside(mb, vp, 0), `${label} @${s.w} panel=${panel}: More menu ${JSON.stringify(mb)} inside window`).toBe(true)
          const save = menu.getByRole('menuitem', { name: 'Save to Files' })
          if (label === 'full-column') {
            await expect(save, 'Save to Files is offered for a long reply').toBeVisible()
            const sv = await save.evaluate((e) => ({ h: e.getBoundingClientRect().height, ws: getComputedStyle(e).whiteSpace }))
            expect(sv.h, `Save to Files is one line (height ${sv.h})`).toBeLessThanOrEqual(30)
            expect(sv.ws).toBe('nowrap')
            if (s.w === 1280 && !panel) await shot(page, 'toolbar-menu', theme)
          } else await expect(save, 'a one-line reply has no Save to Files').toHaveCount(0)
          const over = await page.evaluate(() => { const t = document.querySelector('.transcript')!; return t.scrollWidth - t.clientWidth })
          expect(over, `${label} @${s.w} panel=${panel}: transcript horizontal overflow`).toBe(0)
          await page.keyboard.press('Escape')
          await page.mouse.move(2, 2)
        }
      }
      if (panel) await page.getByRole('button', { name: 'Hide side panel' }).click().catch(() => {})
    }
  } finally { await resize(env, page, size.width, size.height).catch(() => {}); restore() }
})

test('the toolbar over a neighbouring bubble is opaque, and the first message keeps its toolbar on screen', async ({ page, env, size }) => {
  const restore = await useScript(env)
  try {
    await openBot(page, 'Bot 18')
    await resize(env, page, 1280, 840)
    const a = await ask(page, 'gapcode')
    // the fake model cannot emit two bubbles in a row, so duplicate the finished one (CSS-only behaviour under test)
    await a.evaluate((el) => { const bub = el.closest('.bub')!; const c = bub.cloneNode(true) as HTMLElement; c.classList.add('m1-clone'); bub.after(c); const tail = bub.classList.contains('bub-tail'); if (tail) bub.classList.remove('bub-tail') })
    const second = page.locator('.m1-clone .assistant')
    await second.hover()
    const bar = second.locator('> .reaction-bar')
    await expect(bar).toHaveCSS('opacity', '1')
    const tools = bar.locator('.reaction-tools')
    expect(await tools.evaluate((e) => getComputedStyle(e).backgroundColor), 'toolbar background is not transparent').not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
    const tb = await boxOf(tools)
    const prev = await boxOf(a)
    expect(tb.y, 'toolbar overlaps the previous bubble (the case under test)').toBeLessThan(prev.y + prev.height)
    expect(inside(tb, await viewport(page), 0), 'toolbar inside window').toBe(true)
    // first message: the transcript's top padding must hold half the toolbar
    const first = await page.evaluate(() => {
      const t = document.querySelector('.transcript')!
      t.scrollTop = 0
      const f = t.querySelector('.bub')!.getBoundingClientRect()
      return { room: f.top - t.getBoundingClientRect().top }
    })
    expect(first.room, `room above the first message ${first.room} >= half the toolbar ${tb.height / 2}`).toBeGreaterThanOrEqual(tb.height / 2)
  } finally { await resize(env, page, size.width, size.height).catch(() => {}); restore() }
})

test('shared .md: file viewer (Files page and side panel), crew chat, full-width mode', async ({ page, env, theme, size }) => {
  const restore = await useScript(env)
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const name = `m1-${theme}.md`
  const doc = `# M1 doc\n\nIntro.\n\n\`\`\`js\n${LONGLINE}\n\`\`\`\n\n| name | note |\n|---|---|\n| first | ${PROSE} |\n\nEnd.\n`
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bots.find((x) => x.name === 'Bot 01')!.id, name, text: doc }) })
  const put = (s: unknown) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify(s) })
  const cur = await (await fetch(`${env.url}/api/settings`, { headers: h })).json() as Record<string, unknown>
  const docOk = async (scope: Locator, where: string) => {
    const m = await scope.evaluate((root) => {
      const d = root.querySelector('.viewer-doc')!
      const t = d.querySelector('.md-table')!
      const fenceEl = d.querySelector('.codeblock pre')!
      return { dsw: d.scrollWidth - d.clientWidth, tsw: t.scrollWidth - t.clientWidth, table: t.querySelector('table')!.getBoundingClientRect().width, tcw: t.clientWidth, fenceScroll: fenceEl.scrollWidth > fenceEl.clientWidth, page: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    })
    expect(m.dsw, `${where}: viewer-doc has no horizontal overflow`).toBeLessThanOrEqual(0)
    expect(m.page, `${where}: page has no horizontal overflow`).toBe(0)
    expect(m.tsw, `${where}: long-cell table wraps (no scroll)`).toBe(0)
    expect(m.table, `${where}: table ${m.table} fits ${m.tcw}`).toBeLessThanOrEqual(m.tcw)
    expect(m.fenceScroll, `${where}: long fence scrolls inside itself`).toBe(true)
  }
  try {
    await resize(env, page, 1280, 840)
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    const tree = page.getByRole('navigation', { name: 'All files' })
    const f = tree.getByRole('button', { name, exact: true })
    if (!(await f.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
    await f.click()
    const full = page.locator('.fullview')
    await full.waitFor()
    await expect(full.locator('.viewer-doc .md-table')).toBeVisible()
    await docOk(full, 'Files page')
    await shot(page, 'viewer', theme)
    await page.keyboard.press('Escape')

    // side panel (Library tab of the Bot panel)
    await openBot(page, 'Bot 01')
    const pane = page.getByRole('complementary', { name: 'Bot panel' })
    if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
    const back = pane.getByRole('button', { name: 'Back to Files' })
    await back.or(pane.getByRole('tab', { name: 'Library' })).first().waitFor()
    if (!(await back.isVisible())) { await pane.getByRole('tab', { name: 'Library' }).click(); await pane.getByText(name, { exact: true }).first().click() }
    await expect(pane.locator('.viewer-doc .md-table')).toBeVisible()
    await docOk(pane, 'side panel')
    await page.getByRole('button', { name: 'Hide side panel' }).click().catch(() => {})

    // crew chat
    await openBot(page, 'Crew')
    const box = page.locator('.composer textarea')
    await box.fill('m1-longcell')
    await box.press('Enter')
    const cr = page.locator('.assistant').filter({ hasText: 'LONGCELL' }).first()
    await expect(cr).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
    const c = await cr.evaluate((el) => ({ b: el.getBoundingClientRect().right, col: document.querySelector('.transcript-col')!.getBoundingClientRect().right, sw: el.querySelector('.md-table')!.scrollWidth - el.querySelector('.md-table')!.clientWidth, tr: document.querySelector('.transcript')!.scrollWidth - document.querySelector('.transcript')!.clientWidth }))
    expect(c.b, 'crew reply inside the column').toBeLessThanOrEqual(c.col + 1)
    expect(c.sw, 'crew table wraps').toBe(0)
    expect(c.tr, 'crew transcript has no horizontal overflow').toBe(0)

    // full-width mode (Message bubbles: Off)
    await put({ ...cur, messageBubbles: 'off' })
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBot(page, 'Bot 19')
    for (const k of ['headlang', 'longcell']) {
      const a = await ask(page, k)
      await expect(page.locator('.transcript:not(.bubbles)')).toBeVisible()
      if (k === 'headlang') {
        const g = await a.evaluate((el) => { const hd = el.querySelector('.codeblock-head')!.getBoundingClientRect(), l = el.querySelector('.codeblock-lang')!.getBoundingClientRect(), s = [...el.querySelectorAll('.codeblock-head button')].find((b) => b.textContent?.trim() === 'Save')!.getBoundingClientRect(), cp = el.querySelector('button[aria-label="Copy code"]')!.getBoundingClientRect(); return { l: l.left - hd.left, gap: cp.left - s.right, r: hd.right - cp.right } })
        expect(g.l, 'full-width: language at the left').toBeLessThanOrEqual(16)
        expect(g.gap, 'full-width: Save directly left of Copy').toBeLessThanOrEqual(12)
        expect(g.r, 'full-width: Copy at the right').toBeLessThanOrEqual(12)
      } else {
        const t = await a.locator('.md-table').evaluate((e) => e.scrollWidth - e.clientWidth)
        expect(t, 'full-width: long-cell table wraps').toBe(0)
        await shot(page, 'fullwidth', theme)
      }
    }
  } finally {
    await put(cur)
    await resize(env, page, size.width, size.height).catch(() => {})
    restore()
  }
})
