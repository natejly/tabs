import { expect, test } from '../fixtures'
import type { Locator, Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// SIDEBAR_AVATAR_SHOTS=<dir> saves sidebar screenshots; SIDEBAR_AVATAR_CPU=<file.json> runs the CPU comparison (slow, wants a quiet machine) and writes its results there.
const SHOTS = process.env.SIDEBAR_AVATAR_SHOTS
const CPU_OUT = process.env.SIDEBAR_AVATAR_CPU
const ENTRIES = {
  'sbav-hold': { match: 'sidebar avatar hold', tool: 'calendar_list', input: {}, holdMs: 8000 },
  'sbav-long': { match: 'sidebar avatar long', tool: 'calendar_list', input: {}, holdMs: 45_000 },
  'sbav-fail': { match: 'sidebar avatar fail', tool: 'calendar_list', input: {}, failWith: 'Scripted sidebar failure' },
}
type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
let before = ''
let nextBot = 0 // each test works in its own Bot (cycles the pool below) so a held turn never leaks into the next
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ page, env }) => { // the page is shared by the worker
  writeFileSync(env.fakeScript, before)
  await page.emulateMedia({ reducedMotion: null })
  await page.evaluate(() => { try { localStorage.clear() } catch { /* */ } })
})

const api = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)
const POOL = [5, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24] // Bots 6-9 sit in the seeded crew, so they have no rail entry of their own
const bot = () => `Bot ${String(POOL[nextBot++ % POOL.length]).padStart(2, '0')}`
const idOf = async (env: Env, name: string): Promise<string> => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === name)!.id
async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}
async function ask(page: Page, text: string, name: string) {
  await openBot(page, name)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
type Layout = 'wide' | 'tile'
/** Wide rows or the collapsed icon rail (a width under the snap point). */
async function layout(page: Page, l: Layout) {
  await page.evaluate((w) => localStorage.setItem('boathouse.railWidth', w), l === 'wide' ? '280' : '104')
  await page.reload(); await page.locator(l === 'wide' ? '.rail.wide' : '.rail:not(.wide)').waitFor()
  await page.locator('.splash-over').waitFor({ state: 'detached' }) // the launch splash cross-fades for ~360 ms after the rail exists, and covers it (elementFromPoint, clicks)
}
const entry = (page: Page, id: string, l: Layout) => page.locator(l === 'wide' ? `.rail-row[data-id="${id}"]` : `.rail-bot[data-id="${id}"]`)
const ava = (e: Locator) => e.locator('.ava-rail .ava')
const mood = (e: Locator, m: string) => expect(ava(e)).toHaveAttribute('data-mood', m, { timeout: 20_000 })

const CSS_META = ['offset', 'easing', 'composite', 'computedOffset']
/** Compositor-only properties: `transform` and the individual transform properties the livelier avatars use (0fc1d4c8: scale for stroke/breath/pop, translate and rotate for bob and sway). */
const COMPOSITOR = ['transform', 'opacity', 'translate', 'rotate', 'scale']
/** Every animation under each rail avatar: its mood, whether it targets the svg, and the properties it touches. */
const railAnims = (page: Page) => page.locator('.rail').evaluate((rail) => [...rail.querySelectorAll('.ava-rail .ava')].map((el) => ({
  label: el.getAttribute('aria-label'), mood: el.getAttribute('data-mood'),
  anims: el.getAnimations({ subtree: true }).map((a) => {
    const e = a.effect as KeyframeEffect
    return { svg: e.target instanceof SVGElement, html: e.target instanceof HTMLElement, props: [...new Set(e.getKeyframes().flatMap((k) => Object.keys(k)))] }
  }),
})))
/** A mood change plays a 0.5 s one-shot pop on the avatar (0fc1d4c8); stillness is judged once it has finished. */
const popSettled = (page: Page) => expect.poll(async () => (await railAnims(page)).filter((x) => x.mood !== 'working').flatMap((x) => x.anims).length, { timeout: 5_000, message: 'the mood-change pop ends and leaves non-working avatars still' }).toBe(0)
const noneAnimating = (r: Awaited<ReturnType<typeof railAnims>>) => {
  expect(r.length).toBeGreaterThan(1)
  for (const x of r) expect(x.anims, `${x.label} (${x.mood})`).toEqual([])
}
/** Nothing is working yet: earlier tests' turns have ended. */
const quiet = (page: Page) => expect.poll(() => page.locator('.rail .ava-rail .ava[data-mood="working"]').count(), { timeout: 60_000 }).toBe(0)

for (const l of ['wide', 'tile'] as const) {
  test(`${l}: every Bot wears the 3D avatar with a mood; the chat has no corner avatar`, async ({ page, env }) => {
    await layout(page, l)
    const name = bot(), id = await idOf(env, name)
    await openBot(page, name)
    const e = entry(page, id, l)
    await e.scrollIntoViewIfNeeded()
    await expect(ava(e)).toHaveAttribute('data-mood', /^(idle|working)$/)
    await expect(page.locator('.rail .rail-bot, .rail .rail-row[data-id]:not(.rail-row-crew):not([data-id="more"]):not([data-id="hidden"]):not([data-id="bench"])').first()).toBeVisible()
    const bad = await page.locator('.rail .rail-bot, .rail .rail-row[data-id]:not(.rail-row-crew):not([data-id="more"]):not([data-id="hidden"]):not([data-id="bench"])').evaluateAll((els) => els.filter((x) => !x.querySelector('.ava-rail .ava[data-mood]')).map((x) => x.getAttribute('data-id')))
    expect(bad, 'entries without a rail avatar').toEqual([])
    await expect(page.locator('.ava-wrap')).toHaveCount(0)
    await expect(page.locator('.chat .ava')).toHaveCount(0)
    await expect.poll(async () => { const b = await ava(e).boundingBox(); return !!b && Math.round(b.width) === 38 && Math.round(b.height) === 38 }).toBe(true)
  })

  test(`${l}: working animates only that Bot (transform/opacity on HTML layers); the turn ending stops it`, async ({ page, env }) => {
    await layout(page, l)
    await quiet(page)
    const name = bot(), id = await idOf(env, name)
    await ask(page, 'sidebar avatar hold', name)
    const e = entry(page, id, l)
    await e.scrollIntoViewIfNeeded()
    await expect.poll(() => page.locator('.typing-row').innerText(), { timeout: 20_000 }).toMatch(/Reading your calendar|Thinking/)
    await mood(e, 'working')
    const r = await railAnims(page)
    const mine = r.find((x) => x.label?.startsWith(`${name}:`))!
    expect(mine.anims.length, 'the working Bot animates').toBeGreaterThan(0)
    for (const a of mine.anims) {
      expect(a.svg, 'no svg element animates').toBe(false); expect(a.html).toBe(true)
      expect(a.props.filter((p) => !CSS_META.includes(p)).every((p) => COMPOSITOR.includes(p)), a.props.join()).toBe(true)
    }
    noneAnimating(r.filter((x) => x !== mine))

    // the turn ends: back to idle and still
    await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 30_000 })
    await mood(e, 'idle')
    await popSettled(page)
    noneAnimating(await railAnims(page))
  })

  test(`${l}: an error shows as a still avatar with a visible mark and text; it survives a reload; a reply or a new chat clears it`, async ({ page, env }) => {
    await layout(page, l)
    await quiet(page)
    const name = bot(), id = await idOf(env, name)
    const e = entry(page, id, l)
    const failIt = async () => {
      const box = page.getByRole('textbox', { name: 'Message' })
      await box.fill('sidebar avatar fail'); await box.press('Enter')
      await mood(e, 'error')
    }
    await openBot(page, name)
    await e.scrollIntoViewIfNeeded()
    await failIt()
    await popSettled(page)
    noneAnimating(await railAnims(page))
    const mk = ava(e).locator('.mk.err')
    await expect(mk).toBeVisible()
    const mb = (await mk.boundingBox())!, ab = (await ava(e).boundingBox())!
    expect(mb.x >= ab.x - 1 && mb.x + mb.width <= ab.x + ab.width + 1 && mb.y >= ab.y - 1, 'the mark stays inside the avatar box').toBe(true)
    if (l === 'tile') await expect(e).toHaveAttribute('aria-description', 'Hit an error')
    else await expect(e).toHaveAccessibleName(/hit an error/i)
    if (l === 'tile') await expect(e).toHaveAttribute('aria-label', name) // the name itself is unchanged

    // server seed: a fresh page has no live events
    await page.reload(); await page.locator('.rail').waitFor()
    await openBot(page, name)
    await e.scrollIntoViewIfNeeded()
    await mood(e, 'error')

    // a later successful reply clears it
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('all good now'); await box.press('Enter')
    await mood(e, 'idle')
    await expect(ava(e).locator('.mk.err')).toHaveCount(0)

    // a new chat (fresh session) clears it too
    await failIt()
    await page.keyboard.press('ControlOrMeta+n')
    await mood(e, 'idle')
    await expect(ava(e).locator('.mk.err')).toHaveCount(0)
  })

  test(`${l}: reduced motion keeps the working mood but nothing runs`, async ({ page, env }) => {
    await layout(page, l)
    await quiet(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const name = bot(), id = await idOf(env, name)
    await ask(page, 'sidebar avatar hold', name)
    const e = entry(page, id, l)
    await e.scrollIntoViewIfNeeded()
    await expect.poll(() => page.locator('.typing-row').innerText(), { timeout: 20_000 }).toMatch(/Reading your calendar|Thinking/)
    await mood(e, 'working')
    const r = await railAnims(page)
    expect(r.find((x) => x.mood === 'working')).toBeTruthy()
    for (const x of r) expect(x.anims, `${x.label} (${x.mood})`).toEqual([])
  })

  test(`${l}: the unread dot stays on top of the avatar`, async ({ page, env }) => {
    await layout(page, l)
    const a = bot(), b = bot(), id = await idOf(env, a)
    await openBot(page, a); await openBot(page, b)
    await api(env, 'PATCH', `/api/agents/${id}`, { markedUnread: true })
    const e = entry(page, id, l)
    await e.scrollIntoViewIfNeeded()
    const dot = e.locator('.unread-dot')
    await expect(dot).toBeVisible()
    const top = await dot.evaluate((d) => { const r = d.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === d || d.contains(t)) })
    expect(top, 'the dot is the topmost element at its centre').toBe(true)
    await expect(ava(e)).toBeVisible()
  })
}

test('Animated avatar off: flat avatars in the sidebar, no 3D layers, rows still open the chat', async ({ page, env }) => {
  for (const l of ['wide', 'tile'] as const) {
    await page.evaluate(() => localStorage.setItem('boathouse.avatarPresence', '0'))
    await layout(page, l)
    await expect(page.locator('.rail .ava-rail')).toHaveCount(0)
    await expect(page.locator('.rail .ava')).toHaveCount(0)
    const name = bot(), id = await idOf(env, name)
    const e = entry(page, id, l)
    await e.scrollIntoViewIfNeeded()
    await expect(e.locator('.pb, .bhm')).toHaveCount(1)
    await e.click()
    await expect(e).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('.composer')).toBeVisible()
  }
})

const shot = async (page: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('.rail').screenshot({ path: `${SHOTS}/${name}.png` }) } }

test('screenshots: idle, working and error in the wide and collapsed sidebar', async ({ page, env }, info) => {
  test.skip(!SHOTS, 'set SIDEBAR_AVATAR_SHOTS=<dir> to run')
  test.setTimeout(180_000)
  await quiet(page)
  const [idle, work, err] = [bot(), bot(), bot()]
  await openBot(page, err)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('sidebar avatar fail'); await box.press('Enter')
  const errId = await idOf(env, err)
  await expect.poll(async () => errId in (await api(env, 'GET', '/api/agents/failed')), { timeout: 30_000 }).toBe(true)
  await ask(page, 'sidebar avatar long', work)
  for (const l of ['wide', 'tile'] as const) {
    await layout(page, l)
    for (const n of [err, work, idle]) await openBot(page, n)
    for (const n of [err, work, idle]) await entry(page, await idOf(env, n), l).scrollIntoViewIfNeeded()
    await expect(ava(entry(page, await idOf(env, err), l))).toHaveAttribute('data-mood', 'error', { timeout: 20_000 })
    await expect(ava(entry(page, await idOf(env, work), l))).toHaveAttribute('data-mood', 'working', { timeout: 20_000 })
    await page.waitForTimeout(400)
    await shot(page, `${l}-${info.project.name}`)
    await page.locator('.rail').evaluate((r) => { r.querySelector('[data-id]')?.scrollIntoView({ block: 'start' }) })
  }
  await quiet(page) // the long turn runs out by itself (stop-all would leave the app Stopped)
})

// CPU: percentCPUUsage is since the last call, so each window is one call to reset and one to read.
type Sample = { total: number; Tab: number; GPU: number; Browser: number }
const sample = async (env: Env): Promise<Sample> => env.app.evaluate(({ app }) => {
  const m = app.getAppMetrics(), by = (t: string) => m.filter((p) => p.type === t).reduce((s, p) => s + p.cpu.percentCPUUsage, 0)
  return { total: m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0), Tab: by('Tab'), GPU: by('GPU'), Browser: by('Browser') }
})
test('CPU: flat avatars idle, 3D avatars idle, 3D avatars with one working chat', async ({ page, env }) => {
  test.skip(!CPU_OUT, 'set SIDEBAR_AVATAR_CPU=<output file> to run')
  test.setTimeout(1_800_000)
  const results: ({ scenario: string; round: number } & Sample)[] = []
  const run = async (scenario: string, round: number) => {
    if (scenario === 'flat-idle') await page.evaluate(() => localStorage.setItem('boathouse.avatarPresence', '0')); else await page.evaluate(() => localStorage.removeItem('boathouse.avatarPresence'))
    await layout(page, 'wide')
    for (const i of POOL.slice(0, 8)) await openBot(page, `Bot ${String(i).padStart(2, '0')}`) // a full-looking sidebar
    await expect.poll(async () => ((await api(env, 'GET', '/api/agents')) as { status: string }[]).filter((a) => a.status !== 'idle').length, { timeout: 60_000 }).toBe(0)
    if (scenario === 'ava-working') {
      const name = bot()
      await ask(page, 'sidebar avatar long', name)
      await mood(entry(page, await idOf(env, name), 'wide'), 'working')
    }
    await page.waitForTimeout(1500)
    await sample(env)
    const s: Sample[] = []
    for (let i = 0; i < 6; i++) { await page.waitForTimeout(5000); s.push(await sample(env)) }
    const avg = (k: keyof Sample) => +(s.reduce((a, x) => a + x[k], 0) / s.length).toFixed(2)
    results.push({ scenario, round, total: avg('total'), Tab: avg('Tab'), GPU: avg('GPU'), Browser: avg('Browser') })
    await expect.poll(async () => ((await api(env, 'GET', '/api/agents')) as { status: string }[]).filter((a) => a.status !== 'idle').length, { timeout: 90_000 }).toBe(0)
  }
  const all = ['flat-idle', 'ava-idle', 'ava-working']
  for (let round = 0; round < 3; round++) for (const n of [...all.slice(round), ...all.slice(0, round)]) await run(n, round + 1) // rotated order
  writeFileSync(CPU_OUT!, JSON.stringify(results, null, 2))
  console.log('scenario\tround\ttotal%\tTab%\tGPU%\tBrowser%')
  for (const r of results) console.log(`${r.scenario}\t${r.round}\t${r.total}\t${r.Tab}\t${r.GPU}\t${r.Browser}`)
})
