import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent/9369f616-31b3-44c2-a558-a3bfed1ad9d0/scratchpad/audit2/shots/b1'
mkdirSync(SHOTS, { recursive: true })
const WHITE = 'rgb(255, 255, 255)'
const SAMPLE = '# Bubble heading\n\nA paragraph with a [link](https://example.com) and `inline code`.\n\n| name | qty |\n|:----:|----:|\n| a | 1 |\n\n```js\nconst answer = "forty-two" + 42\n```\n'

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const rgb = (c: string) => (c.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number)
const lum = (c: string) => { const [r, g, b] = rgb(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const css = (el: Locator, prop: 'color' | 'backgroundColor') => el.first().evaluate((e, p) => getComputedStyle(e)[p as 'color'], prop)

async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator(`.composer textarea[placeholder^="Message ${name}"]`)).toBeVisible() // a Main chat (#828) is already open: wait for this Bot's own composer, or the text lands in the old one
}

test('dark chat bubble is a dark surface; text, link, code and table stay readable', async ({ page, env, theme }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['bubble-sample'] = { match: 'bubble-sample', tool: 'none', input: {}, reply: SAMPLE }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  const cfg = await call(env, 'GET', '/api/settings')
  await call(env, 'PUT', '/api/settings', { ...cfg, messageBubbles: 'on' }) // prose is the default now; the bubble surface only exists with bubbles on
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBot(page, 'Bot 07')
    const box = page.locator('.composer textarea')
    await box.fill('bubble-sample')
    await box.press('Enter')
    const bub = page.locator('.transcript.bubbles .bub-agent .assistant').filter({ has: page.locator('.md h1') }).first()
    await expect(bub.locator('.hljs-keyword').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
    const md = bub.locator('.md').first()
    const surface = await css(bub, 'backgroundColor')
    if (theme === 'light') expect(surface).toBe(WHITE)
    else {
      expect(surface).not.toBe(WHITE)
      expect(lum(surface), 'bubble is dark').toBeLessThan(0.05)
      expect(lum(surface), 'bubble is lighter than the page').toBeGreaterThan(lum(await css(page.locator('body'), 'backgroundColor')))
      expect(await css(md, 'backgroundColor')).toBe('rgba(0, 0, 0, 0)') // no second paper inside the bubble
    }
    const text: Record<string, Locator> = { paragraph: md.locator('> p').first(), heading: md.locator('h1'), link: md.locator('a').first(), inlineCode: md.locator(':not(pre) > code').first(), th: md.locator('th').first(), td: md.locator('td').first(), keyword: md.locator('.hljs-keyword').first(), string: md.locator('.hljs-string').first() }
    for (const [k, loc] of Object.entries(text)) {
      // inline code / code block sit on their own background, everything else on the bubble
      const on = k === 'inlineCode' ? await css(loc, 'backgroundColor') : ['keyword', 'string'].includes(k) ? await css(md.locator('.codeblock'), 'backgroundColor') : surface
      expect(ratio(await css(loc, 'color'), on), `${theme} ${k} contrast`).toBeGreaterThanOrEqual(4.5)
    }
    if (theme === 'dark') {
      const paragraph = ratio(await css(text.paragraph, 'color'), surface)
      console.log(`bubble ${surface}, text ${await css(text.paragraph, 'color')}, ratio ${paragraph.toFixed(2)}`)
      expect(await css(md.locator('.codeblock'), 'backgroundColor'), 'code block differs from the bubble').not.toBe(surface)
    }
    await bub.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOTS}/bubble-${theme}.png` })
  } finally { writeFileSync(env.fakeScript, raw); await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), messageBubbles: cfg.messageBubbles }) }
})


test('wizard: Skip setup is on step 1 only, the phone step follows Tailscale, steps shot', async ({ page, env, boot, theme }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  await boot()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByText("Hi, I'm Pebble.")).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Skip setup', exact: true })).toHaveCount(1)
  // the fixture cannot toggle Tailscale (contextBridge is read-only), so assert against whatever this Mac reports
  const ts = await page.evaluate(() => (window as any).desktop.tailscaleIp().catch(() => null)) as { ip?: string } | null
  const phoneWanted = !!ts?.ip && !(await call(env, 'GET', '/api/onboarding')).detected?.phone
  const seen: string[] = []
  const total = Number(/of (\d+)/.exec((await dlg.getByRole('img', { name: /^Step \d+ of \d+$/ }).getAttribute('aria-label')) ?? '')?.[1])
  for (let i = 0; i < 10; i++) {
    const t = (await dlg.locator('h2').first().textContent({ timeout: 10_000 }))?.trim() ?? `step${i}`
    seen.push(t)
    await expect(dlg.getByRole('img', { name: `Step ${i + 1} of ${total}`, exact: true })).toBeVisible()
    await expect(dlg.getByRole('button', { name: 'Skip setup', exact: true })).toHaveCount(i === 0 ? 1 : 0)
    await page.screenshot({ path: `${SHOTS}/wizard-${theme}-${i + 1}-${t.replace(/\W+/g, '-').toLowerCase()}.png` })
    if (t === 'A quick look around') break
    const skip = dlg.getByRole('button', { name: 'Skip step', exact: true })
    await skip.click()
  }
  expect(seen.length, 'dots count matches the steps actually shown').toBe(total)
  if (phoneWanted) expect(seen).toContain('iPhone')
  else expect(seen, `Tailscale ip: ${ts?.ip}`).not.toContain('iPhone')
  await call(env, 'POST', '/api/onboarding/complete')
})
