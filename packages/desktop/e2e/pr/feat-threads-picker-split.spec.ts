import type { Page } from '@playwright/test'
import { boxOf, expect, setMainSize, test } from '../fixtures'

const OUT = '/Users/natejly/Desktop/personal-agent/qa-shots/threads-picker-split'
const rail = (page: Page, name: string) => page.locator(`.rail-tile[aria-label="${name}"]`)

/** Replays a sidebar-Bot drag onto the chat area's right edge (native DnD cannot be driven by the mouse in Electron; see tiles.spec.ts). */
async function splitRight(page: Page, name: string) {
  const b = await boxOf(page.locator('.chat-area'))
  const x = b.x + b.width - 12, y = b.y + b.height / 2
  const handle = await rail(page, name).elementHandle()
  await page.waitForFunction(([px, py]) => { const e = document.elementFromPoint(px!, py!); return !!e && e !== document.documentElement }, [x, y])
  await page.evaluate(([el, px, py]) => {
    const dt = new DataTransfer()
    const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: px as number, clientY: py as number }))
    fire(el as Element, 'dragstart')
    const over = document.elementFromPoint(px as number, py as number)!
    fire(over, 'dragenter'); fire(over, 'dragover'); fire(over, 'drop'); fire(el as Element, 'dragend')
  }, [handle, x, y] as const)
}

/** Both themes from the one (dark) project: the light projects fail the fixture's theme check on this machine for every spec. */
async function shot(page: Page, env: { url: string; token: string }, name: string, themes = ['dark', 'light']) {
  const put = async (theme: string) => {
    const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const cur = await (await fetch(env.url + '/api/settings', { headers: h })).json() as object
    await fetch(env.url + '/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, theme }) })
  }
  const h = { authorization: `Bearer ${env.token}` }
  const start = ((await (await fetch(env.url + '/api/settings', { headers: h })).json()) as { theme: string }).theme // the worker's server is shared: leave the project's own theme behind
  for (const t of themes) {
    await put(t)
    await page.waitForFunction((v) => document.documentElement.getAttribute('data-theme') === v || (v === 'dark' && document.documentElement.getAttribute('data-theme') !== 'light'), t)
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/${name}-${t}.png` })
  }
  await put(start)
}

test('model picker: provider names on the rail, bare model names in rows', async ({ page, env }) => {
  await rail(page, 'Bot 01').click()
  await page.locator('.mp-trigger').click()
  const pop = page.locator('.mp-pop')
  await expect(pop).toBeVisible()
  const names = await pop.locator('.mp-route-name').allTextContents()
  expect(names.length).toBeGreaterThan(1)
  expect(names).toContain('Anthropic')
  const rows = await pop.locator('.mp-opt .truncate').allTextContents()
  expect(rows.length).toBeGreaterThan(0)
  for (const r of rows) expect(r).not.toMatch(/^Claude /)
  await expect(pop.locator('.mp-opt img, .mp-opt svg:not(.mp-radio svg)')).toHaveCount(0)
  await shot(page, env, 'picker')
  await pop.locator('.mp-search').fill('sonnet')
  await expect(pop.locator('.mp-opt').first()).toBeVisible()
  await page.keyboard.press('Escape')
})

test('split view: separate cards with a gap; right pane tabs are clean', async ({ page, env, size }) => {
  await setMainSize(env.app, page, size.width, size.height) // an earlier spec may leave the window small, which stacks the tiles
  await rail(page, 'Bot 01').click()
  await expect(page.locator('.chat-area')).toBeVisible()
  await shot(page, env, 'single')
  await splitRight(page, 'Bot 02')
  const tiles = page.locator('.tile')
  await expect(tiles).toHaveCount(2)
  // tiles animate into place: re-read both boxes until the layout settles
  await expect(async () => {
    const [a, b] = [await boxOf(tiles.nth(0)), await boxOf(tiles.nth(1))]
    const left = a.x < b.x ? a : b, right = a.x < b.x ? b : a
    const top = a.y < b.y ? a : b, bottom = a.y < b.y ? b : a
    // side by side or stacked, whichever the grid picked: the panes are flush with a 1px divider (#835: no gap between cards any more), never overlapping
    const gap = Math.max(right.x - (left.x + left.width), bottom.y - (top.y + top.height))
    expect(gap).toBeGreaterThanOrEqual(-0.5)
    expect(gap).toBeLessThanOrEqual(3)
    const strip = await boxOf(page.getByRole('tablist', { name: 'Open tabs' }))
    expect(top.y - (strip.y + strip.height)).toBeLessThanOrEqual(8) // top-row panes sit flush under the tab strip (#835)
  }).toPass({ timeout: 7000 })
  await shot(page, env, 'split')
  await page.locator('.tile').first().getByRole('button', { name: /minimi/i }).first().click().catch(() => {})
  await shot(page, env, 'split-min')
})

test('right pane tabs: transparent except the selected one', async ({ page, env }) => {
  const light = async () => { await shot(page, env, 'pane', ['light']) }
  await rail(page, 'Bot 01').click()
  await page.keyboard.press('ControlOrMeta+i')
  const pane = page.locator('.right-pane')
  await expect(pane).toBeVisible()
  await pane.getByRole('tab', { name: 'Library' }).click()
  // select-all in the chat must not paint the chrome: tab labels are user-select none and stay out of the selection
  await page.locator('.bubbles').first().click({ position: { x: 5, y: 5 } }).catch(() => {})
  await page.keyboard.press('ControlOrMeta+a')
  expect(await pane.locator('.pane-tabs button').first().evaluate((e) => getComputedStyle(e).userSelect)).toBe('none')
  // (Selection.toString still lists user-select:none text, so the check is the computed style plus the select-all screenshot below)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(600) // color transition
  const bgs = await pane.locator('.pane-tabs > [role="tab"]').evaluateAll((els) => els.map((e) => [e.textContent, e.getAttribute('aria-selected'), getComputedStyle(e).backgroundColor]))
  for (const [, sel, bg] of bgs) {
    if (sel === 'true') expect(bg).not.toBe('rgba(0, 0, 0, 0)')
    else expect(bg).toBe('rgba(0, 0, 0, 0)')
  }
  await shot(page, env, 'pane', ['dark'])
  await light()
  await expect(pane).toBeVisible()
})
