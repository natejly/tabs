import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const F = '```'
const LONG = `const long = "${'abcdefghij'.repeat(60)}"; // trailing`
const MAIN = [
  'HL-MAIN-DONE', '',
  `${F}ts\n// the comment\nconst answer: string = "forty-two"\n${F}`, '',
  `${F}html\n<img src=x onerror=alert(1)>\n${F}`, '',
  `${F}ts\nconst x = '<img src=x onerror=alert(2)>'\n${F}`, '',
  `${F}ts\n${LONG}\n${F}`, '',
  `${F}nosuchlang\n${LONG}\n${F}`, '',
  `${F}nosuchlang\nconst answer = "forty-two" // not highlighted\n${F}`,
].join('\n')
const BIG = `HL-BIG-DONE\n\n${F}ts\n${'const a = 1; // pad\n'.repeat(1100)}${F}\n\n${F}ts\nconst small = 1\n${F}`
const SAMPLES: Record<string, string> = {
  ts: 'import { a } from "b"\n// c\ninterface T { x: number }\nexport const f = async (n: T): Promise<string> => `v${n.x}` + /re+/.test("s") + 1.5',
  js: 'function f(a) { return a ? null : { k: "v", n: 0x1f } } // c\nclass A extends B { static x = true }',
  json: '{ "k": "v", "n": 1.5e3, "t": true, "z": null, "a": [1, 2] }',
  bash: '# c\nfor f in *.ts; do echo "$f" | grep -E \'x\' > /dev/null; done\nexport A=1 && if [ -f x ]; then ls; fi',
  python: '# c\n@dec\ndef f(a: int = 1) -> str:\n    """doc"""\n    return f"{a}" if a else None\nclass A(B): pass',
  html: '<!-- c -->\n<div class="a" id=\'b\' data-x=1>text &amp; <b>bold</b></div>\n<script>let a = 1</script>',
  css: '/* c */\n@media (min-width: 1px) { .a > b:hover, #c { color: #fff; margin: 1.5em; background: url("x") } }',
  diff: '--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old line\n+new line\n context',
  yaml: '# c\nkey: value\nlist:\n  - a: "s"\n  - b: 1\nanchor: &x true\nref: *x',
  sql: '-- c\nSELECT a, COUNT(*) AS n FROM t WHERE b = \'x\' AND c > 1 GROUP BY a ORDER BY n DESC;',
  swift: '// c\nstruct S: Codable { let a: Int; var b: String? }\nfunc f(_ x: Int) -> String { guard x > 0 else { return "no" }; return "\\(x)" }',
  markdown: '# Title\n\n*em* **strong** `code` [link](http://x.test)\n\n- item\n> quote',
}
const SAMPLES_REPLY = 'HL-LANGS-DONE\n\n' + Object.entries(SAMPLES).map(([l, c]) => `${F}${l}\n${c}\n${F}`).join('\n\n')

async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}
async function send(page: Page, text: string) {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}

/** WCAG contrast of an element's colour against its nearest opaque ancestor background; translucent layers (and a translucent fg) are composited, not skipped. */
const CONTRAST = `(el) => {
  const rgba = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 } }
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 })
  const lum = (c) => { const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
  const layers = []
  for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c.a > 0) layers.push(c); if (c.a === 1) break }
  let bg = layers.length && layers[layers.length - 1].a === 1 ? layers.pop() : { r: 255, g: 255, b: 255, a: 1 }
  while (layers.length) bg = over(layers.pop(), bg)
  const fg = over(rgba(getComputedStyle(el).color), bg)
  const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a)
  return { ratio: (hi + 0.05) / (lo + 0.05), fg: [fg.r, fg.g, fg.b].map(Math.round).join(','), bg: [bg.r, bg.g, bg.b].map(Math.round).join(',') }
}`
type C = { ratio: number; fg: string; bg: string }
const contrastOf = (page: Page, sel: string): Promise<C[]> => page.evaluate(`(() => { const f = ${CONTRAST}; return [...document.querySelectorAll(${JSON.stringify(sel)})].map(f) })()`) as Promise<C[]>

async function reply(page: Page, env: { fakeScript: string }, id: string, match: string, text: string, fn: () => Promise<void>) {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script[id] = { match, tool: '', input: {}, reply: text }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try { await fn() } finally { writeFileSync(env.fakeScript, raw) }
}

test('fences highlight lazily with readable colours, plain where the rules say so, layout unchanged', async ({ page, env, theme }) => {
  await reply(page, env, 'hl-main', 'hl-main-ask', MAIN, async () => {
    await openBot(page, 'Bot 05')
    await send(page, 'hl-main-ask')
    const md = page.locator('.assistant .md').filter({ hasText: 'HL-MAIN-DONE' }).first()
    await expect(md.locator('.hljs-keyword').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
    const blocks = md.locator('.codeblock')
    await expect(blocks).toHaveCount(6)
    const [ts, html, tsImg, tsLong, plainLong, unknown] = [0, 1, 2, 3, 4, 5].map((i) => blocks.nth(i))

    // token spans, in both themes
    await ts.evaluate((e) => e.setAttribute('data-scope', 'ts'))
    await expect(ts.locator('.hljs-keyword').first()).toBeVisible()
    await expect(ts.locator('.hljs-string').first()).toBeVisible()
    await expect(ts.locator('.hljs-comment').first()).toBeVisible()
    for (const cls of ['hljs-keyword', 'hljs-string', 'hljs-comment']) {
      const [c] = await contrastOf(page, `[data-scope="ts"] .${cls}`)
      expect(c, `${cls} sampled`).toBeTruthy()
      console.log(`CONTRAST ${theme} ${cls} fg=rgb(${c!.fg}) bg=rgb(${c!.bg}) ${c!.ratio.toFixed(2)}`)
      expect(c!.ratio, `${theme} ${cls}`).toBeGreaterThanOrEqual(4.5)
    }
    await expect(ts.locator('code')).toHaveClass('language-ts')

    // markup in a fence is text
    for (const b of [html, tsImg]) {
      await expect(b.locator('img')).toHaveCount(0)
      await expect(b.locator('pre')).toContainText('<img src=x onerror=alert(')
    }

    // a long line scrolls
    const sc = await tsLong.locator('pre').evaluate((p) => ({ sw: p.scrollWidth, cw: p.clientWidth }))
    expect(sc.sw, 'long line scrolls').toBeGreaterThan(sc.cw)

    // highlighted vs identical plain text: spans are colour-only, so the geometry matches
    await expect(tsLong.locator('[class^="hljs-"]').first()).toBeVisible()
    await expect(plainLong.locator('[class^="hljs-"]')).toHaveCount(0)
    const geo = (b: typeof tsLong) => b.evaluate((e) => { const p = e.querySelector('pre')!; const r = e.getBoundingClientRect(), q = p.getBoundingClientRect(); const R = (n: number) => Math.round(n * 100) / 100; return { w: R(r.width), h: R(r.height), pw: R(q.width), ph: R(q.height), sw: p.scrollWidth, sh: p.scrollHeight } })
    expect(await geo(tsLong)).toEqual(await geo(plainLong))

    // unknown language: plain, no auto-detect
    await expect(unknown.locator('[class^="hljs-"]')).toHaveCount(0)
    await expect(unknown.locator('.codeblock-lang')).toHaveText('nosuchlang')

    // Copy returns the exact source
    await page.evaluate(() => { (navigator.clipboard as any).writeText = async (t: string) => { (window as any).__copied = t } })
    await tsLong.getByRole('button', { name: 'Copy code' }).click()
    expect(await page.evaluate(() => (window as any).__copied)).toBe(LONG)
    await ts.getByRole('button', { name: 'Copy code' }).click()
    expect(await page.evaluate(() => (window as any).__copied)).toBe('// the comment\nconst answer: string = "forty-two"')
  })
})

test('a fence over 20000 characters stays plain while a small one highlights', async ({ page, env }) => {
  await reply(page, env, 'hl-big', 'hl-big-ask', BIG, async () => {
    await openBot(page, 'Bot 05')
    await send(page, 'hl-big-ask')
    const md = page.locator('.assistant .md').filter({ hasText: 'HL-BIG-DONE' }).first()
    // the small fence proves the chunk loaded, so the big one is plain by rule, not by timing
    await expect(md.locator('.codeblock').nth(1).locator('.hljs-keyword').first()).toBeVisible({ timeout: 30_000 })
    expect((await md.locator('.codeblock').first().locator('code').innerText()).length).toBeGreaterThan(20000)
    await expect(md.locator('.codeblock').first().locator('[class^="hljs-"]')).toHaveCount(0)
  })
})

// Streaming-stays-plain is not asserted here: the fake provider's deltas reach the page in one step (a probe never saw `.md.streaming` with a fence), so the window cannot be observed deterministically. The rule is covered by the CodeBlock test in src/test/highlight.test.ts.

test('every token class from all twelve grammars is readable', async ({ page, env, theme }) => {
  await reply(page, env, 'hl-langs', 'hl-langs-ask', SAMPLES_REPLY, async () => {
    await openBot(page, 'Bot 05')
    await send(page, 'hl-langs-ask')
    const md = page.locator('.assistant .md').filter({ hasText: 'HL-LANGS-DONE' }).first()
    await expect(md.locator('.hljs-keyword').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
    await expect(md.locator('.codeblock')).toHaveCount(Object.keys(SAMPLES).length)
    const per = await md.locator('.codeblock').evaluateAll((bs) => bs.map((b) => b.querySelector('.codeblock-lang')!.textContent + ':' + b.querySelectorAll('[class^="hljs-"]').length))
    console.log('SPANS', per.join(' '))
    for (const p of per) expect(Number(p.split(':')[1]), `${p} has tokens`).toBeGreaterThan(0)
    const seen = new Map<string, number>()
    const rows = await page.evaluate(`(() => { const f = ${CONTRAST}; return [...document.querySelectorAll('.assistant .md .codeblock code span')].filter((s) => s.closest('.md').textContent.includes('HL-LANGS-DONE')).map((s) => ({ cls: s.className, ...f(s) })) })()`) as (C & { cls: string })[]
    for (const r of rows) { const k = `${r.cls} fg=rgb(${r.fg}) bg=rgb(${r.bg})`; if (!seen.has(k) || r.ratio < seen.get(k)!) seen.set(k, r.ratio) }
    for (const [k, v] of seen) console.log(`CLASS ${theme} ${k} ${v.toFixed(2)}`)
    expect(rows.length).toBeGreaterThan(30)
    for (const [k, v] of seen) expect(v, `${theme} ${k}`).toBeGreaterThanOrEqual(4.5)
  })
})

test('a markdown file in the viewer highlights its fences', async ({ page, env, theme }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const name = `hl-${theme}.md`
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bots.find((x) => x.name === 'Bot 01')!.id, name, text: `# Doc\n\n${F}ts\nconst a = "x" // c\n${F}\n` }) })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  const f = tree.getByRole('button', { name, exact: true })
  if (!(await f.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
  await f.click()
  const doc = page.locator('.fullview .viewer-doc').first()
  for (const c of ['hljs-keyword', 'hljs-string', 'hljs-comment']) await expect(doc.locator(`.${c}`).first()).toBeVisible({ timeout: 30_000 })
  for (const c of await contrastOf(page, '.fullview .viewer-doc .codeblock code span')) expect(c.ratio, `${theme} viewer`).toBeGreaterThanOrEqual(4.5)
})
