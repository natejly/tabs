import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test, deleteBotsItCreates, setMainSize, type Box } from '../fixtures'

/**
 * Split panes: the composer, its model/mode row and every other child stay inside their pane (the column cap and side padding follow the PANE width,
 * not the window), panes sit flush under the tab strip, only the focused pane has a ring. Drags are replayed with DragEvents (see feat-workbench-tabs).
 */
const SHOTS = process.env.SPLIT_SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/split-pane-layout'
deleteBotsItCreates()

async function dragTab(page: Page, id: string, to: Box, at: { fx: number; fy: number }) {
  await page.evaluate(([tabId, x, y]) => {
    const src = document.querySelector(`[data-tab="${CSS.escape(tabId as string)}"] .wb-tab-btn`)!
    const dt = new DataTransfer()
    const fire = (el: Element, type: string) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
    fire(src, 'dragstart')
    const over = document.elementFromPoint(x as number, y as number)!
    fire(over, 'dragenter'); fire(over, 'dragover'); fire(over, 'drop'); fire(src, 'dragend')
  }, [id, to.x + to.width * at.fx, to.y + to.height * at.fy] as const)
}

/** Every visible descendant of each pane's composer area must end inside the pane (and the pane's chat must not scroll sideways). */
async function expectContained(page: Page) {
  const bad = await page.evaluate(() => {
    const out: string[] = []
    for (const pane of document.querySelectorAll('.wb-pane')) {
      const p = pane.getBoundingClientRect()
      for (const el of pane.querySelectorAll('.chat .composer-wrap, .chat .composer-wrap *, .chat .transcript-col')) {
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        if (r.right > p.right + 0.5 || r.left < p.left - 0.5) out.push(`${pane.getAttribute('data-tab')}: ${(el as HTMLElement).className || el.tagName} ${r.left.toFixed(1)}..${r.right.toFixed(1)} vs ${p.left.toFixed(1)}..${p.right.toFixed(1)}`)
      }
      const chat = pane.querySelector('.chat') as HTMLElement | null
      if (chat && chat.scrollWidth > chat.clientWidth + 1) out.push(`${pane.getAttribute('data-tab')}: chat scrolls sideways`)
    }
    return out.slice(0, 8)
  })
  expect(bad).toEqual([])
}

test('split panes: composer and footer stay inside each pane; flush strip; shots', async ({ page, env, theme, size }) => {
  test.skip(size.width < 1000, 'sets its own 1280/1600 windows and splits need a stage of 900px+; the 900px project cannot grow past the screen')
  test.setTimeout(150_000)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  const kite = await call('POST', '/api/agents', { name: 'Kite' })
  for (const n of ['Split A', 'Split B', 'Split C']) await call('POST', '/api/agents', { name: n }) // fresh Bots: the seeded ones carry threads (and so tabs) from earlier specs in this worker
  await page.evaluate(() => localStorage.removeItem('boathouse.workbench')) // the app is shared by the project's specs: start from no tabs
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Split A', exact: true }).click()
  for (const [i, bot] of ['Split A', 'Split B', 'Split C'].entries()) {
    await page.keyboard.press('ControlOrMeta+t') // a blank tab; picking a Bot turns it into a fresh thread with that Bot
    await page.locator('.wb-nt-botbtn').filter({ hasText: bot }).click()
    await expect(page.locator('.wb-strip [role="tab"]').nth(i).locator('.wb-ava')).toBeVisible({ timeout: 10_000 })
  }
  await expect.poll(() => page.locator('.wb-strip [role="tab"] .wb-ava').count()).toBeGreaterThanOrEqual(3) // Split A's own thread tab may come with it
  await expect(page.locator('.wb-strip [data-tab^="thread:new:"]')).toHaveCount(0, { timeout: 10_000 }) // temporary ids settled
  const tid = (i: number) => page.locator('.wb-strip [data-tab]').nth(i).getAttribute('data-tab').then((t) => t!)
  const stage = page.locator('.wb-stage')

  // solo, wide (1600) and 1280
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1600)
  await page.locator('.wb-strip [data-tab]').nth(0).locator('.wb-tab-btn').click()
  await shot('solo-wide')
  await expectContained(page)

  await setMainSize(env.app, page, 1280, 800)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280)
  await dragTab(page, await tid(1), (await stage.boundingBox())!, { fx: 0.95, fy: 0.5 })
  await expect(page.locator('.tile')).toHaveCount(2)
  await page.waitForTimeout(500)
  await expectContained(page)

  // flush: panes start at the stage's left/top edge, divide on one shared x, and no pane has a ring or glow
  const sb = (await stage.boundingBox())!
  const [a, b] = [await page.locator('.tile').nth(0).boundingBox(), await page.locator('.tile').nth(1).boundingBox()]
  const [l, r] = a!.x < b!.x ? [a!, b!] : [b!, a!]
  expect(Math.abs(l.x - sb.x)).toBeLessThan(1)
  expect(Math.abs(l.y - sb.y)).toBeLessThan(1)
  expect(Math.abs(r.x - (l.x + l.width))).toBeLessThan(1)
  expect(Math.abs(r.x + r.width - (sb.x + sb.width))).toBeLessThan(1)
  await expect(page.locator('.tile.focused')).toHaveCount(1)
  for (const t of await page.locator('.tile').all()) { // only the 1px dividers: no ring, glow or card shadow
    expect(await t.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none')
    expect(await t.evaluate((el) => getComputedStyle(el, '::after').boxShadow)).not.toMatch(/\b[2-9]px inset/)
  }
  await expectContained(page)
  await shot('split-1280')

  // side panel open inside a split pane
  await page.keyboard.press('ControlOrMeta+i')
  await page.waitForTimeout(500)
  await expectContained(page)
  await shot('split-1280-sidepanel')
  await page.keyboard.press('ControlOrMeta+i')

  // three panes
  await dragTab(page, await tid(2), (await stage.boundingBox())!, { fx: 0.95, fy: 0.5 })
  await expect(page.locator('.tile')).toHaveCount(3)
  await page.waitForTimeout(500)
  await expectContained(page)
  await shot('three-panes-1280')

  // wide window split (1600)
  await setMainSize(env.app, page, 1600, 1000)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1600)
  await page.waitForTimeout(500)
  await expectContained(page)
  await shot('three-panes-wide')
})
