import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { deleteBotsItCreates, expect, test } from '../fixtures'

const SHOTS = process.env.QL_SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/quicklook'
deleteBotsItCreates()

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, ...(body === undefined || body instanceof FormData ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
/** A 480x300 gradient PNG, built here so the spec needs no fixture file. */
function png(w = 480, h = 300): Buffer {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(4); o.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(b)); return Buffer.concat([o, b, c]) }
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; const dx = x - 340, dy = y - 90, sun = dx * dx + dy * dy < 3600; raw[o] = sun ? 244 : 93 + (x / w) * 49; raw[o + 1] = sun ? 198 : 180 - (y / h) * 40; raw[o + 2] = sun ? 78 : 246 }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const BRIEF = '# Offsite venue brief\n\nPrepared for the December offsite.\n\n## Shortlist\n\n- Lakehouse seats forty, has its own kitchen.\n- Mill Hall seats sixty, ten minutes from the station.\n\n| Venue | Seats |\n| --- | --- |\n| Lakehouse | 40 |\n| Mill Hall | 60 |\n\n## Next step\n\nConfirm headcount, then ask both venues for a second-room quote.\n'
const CODE = 'export async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {\n  let last: unknown\n  for (let i = 0; i < tries; i++) {\n    try { return await fn() } catch (e) { last = e }\n  }\n  throw last\n}\n'

/** A fresh Bot with four files (oldest first, so the grid shows d, c, b, a), its Library filtered to it. */
async function open(page: Page, env: Env, name: string) {
  const bot = await call(env, 'POST', '/api/agents', { name })
  await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'a-brief.md', text: BRIEF })
  await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'b-retry.ts', text: CODE })
  const fd = new FormData()
  fd.set('agentId', bot.id)
  fd.set('file', new Blob([png()], { type: 'image/png' }), 'c-venue.png')
  await call(env, 'POST', '/api/files/upload', fd)
  await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'd-notes.txt', text: 'Plain notes.\nSecond line.\n' })
  await page.reload(); await page.locator('.rail').waitFor() // the new Bot reaches the window's list by push; a reload makes sure it is there before the Library rail is read
  await page.locator('.rail').getByRole('button', { name: 'Library', exact: true }).click()
  await page.locator('.lib-rail .lib-row', { hasText: name }).click()
  await expect(page.locator('.lib-grid > .lib-card')).toHaveCount(4)
  return { bot, tile: (n: string) => page.locator('.lib-card-main', { hasText: n }).or(page.locator(`.lib-card-main[aria-label="${n}"]`)).first() }
}
const dlg = (page: Page) => page.getByRole('dialog', { name: /Quick Look/ })
const counter = (page: Page) => page.locator('.ql-count')
const shot = async (page: Page, theme: string, n: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${n}-${theme}.png` }) }

test.describe('Library Quick Look', () => {
  test('click opens it over the grid; arrows and keys move through the list; Esc returns focus to the tile', async ({ page, env, theme }) => {
    const { tile } = await open(page, env, `QL Arrows ${theme}`)
    await tile('d-notes').click()
    await expect(dlg(page)).toBeVisible()
    await expect(dlg(page)).toHaveAttribute('aria-modal', 'true')
    await expect(counter(page)).toHaveText('1 of 4')
    await expect(page.locator('.ql-name')).toHaveText('d-notes.txt')
    await expect(page.locator('.ql-code')).toContainText('Second line.')
    await expect(page.getByRole('button', { name: 'Previous file' })).toBeDisabled()
    await shot(page, theme, '01-text')
    await page.keyboard.press('ArrowRight')
    await expect(counter(page)).toHaveText('2 of 4')
    await expect(page.locator('img.ql-img')).toBeVisible() // c-venue.png
    await shot(page, theme, '02-image')
    await page.getByRole('button', { name: 'Next file' }).click()
    await expect(page.locator('.ql-name')).toHaveText('b-retry.ts')
    await expect(page.locator('.ql-code')).toContainText('export async function retry')
    await shot(page, theme, '03-code')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.ql-paper h1')).toHaveText('Offsite venue brief')
    await expect(page.getByRole('button', { name: 'Next file' })).toBeDisabled()
    await shot(page, theme, '04-markdown')
    await page.keyboard.press('ArrowRight') // clamps at the end
    await expect(counter(page)).toHaveText('4 of 4')
    await page.keyboard.press('ArrowLeft')
    await expect(counter(page)).toHaveText('3 of 4')
    // focus stays inside the dialog however far Tab goes
    for (let n = 0; n < 12; n++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('.ql-panel'))).toBe(true) }
    await page.keyboard.press('Escape')
    await expect(dlg(page)).toHaveCount(0)
    // focus went back to the tile of the file you ended on (b-retry.ts), not the one you opened
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent)).toContain('b-retry')
  })

  test('arrows follow the filtered list; Space opens and closes; the scrim closes', async ({ page, env, theme }) => {
    const { tile } = await open(page, env, `QL Filter ${theme}`)
    await page.locator('.lib-chips').getByRole('button', { name: /^Images/ }).dispatchEvent('click') // the window drag strip sits over the chip row at this size
    await expect(page.locator('.lib-grid > .lib-card')).toHaveCount(1)
    await tile('c-venue').focus()
    await page.keyboard.press('Space')
    await expect(dlg(page)).toBeVisible()
    await expect(counter(page)).toHaveText('1 of 1')
    expect(await page.locator('.ql-panel').getAttribute('data-at')).toBeNull() // keyboard-opened: no entrance
    await expect(page.getByRole('button', { name: 'Next file' })).toBeDisabled()
    await page.keyboard.press('Space')
    await expect(dlg(page)).toHaveCount(0)
    await tile('c-venue').click()
    await expect(dlg(page)).toBeVisible()
    expect(await page.locator('.ql-panel').getAttribute('data-at')).not.toBeNull() // pointer-opened: grows from the tile
    const anims = await page.evaluate(() => document.getAnimations().map((a) => ({ n: (a as CSSAnimation).animationName, props: Object.keys(((a.effect as KeyframeEffect).getKeyframes()[0]) ?? {}).filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)) })).filter((a) => (a.n ?? '').startsWith('ql-')))
    expect(anims.length).toBeGreaterThan(0)
    expect(anims.flatMap((a) => a.props).filter((p) => !['opacity', 'transform'].includes(p))).toEqual([])
    await page.mouse.click((await page.evaluate(() => innerWidth)) - 8, 500) // the scrim (the left edge is the rail, which sits above it)
    await expect(dlg(page)).toHaveCount(0)
  })

  test('double-click and Enter skip the preview and open the file beside the Bot chat', async ({ page, env, theme }) => {
    const { bot, tile } = await open(page, env, `QL Beside ${theme}`)
    await tile('a-brief').dblclick()
    await expect(dlg(page)).toHaveCount(0)
    await expect(page.locator('.top-rail .bs-tab.on [role="tab"]')).toHaveAttribute('aria-label', /a-brief/) // the file opens on the Stage
    await page.locator('.rail').getByRole('button', { name: 'Library', exact: true }).click()
    await page.locator('.lib-rail .lib-row', { hasText: bot.name }).click()
    await tile('d-notes').focus()
    await page.keyboard.press('Enter')
    await expect(dlg(page)).toHaveCount(0)
    await expect(page.locator('.top-rail .bs-tab.on [role="tab"]')).toHaveAttribute('aria-label', /d-notes/)
  })

  test('Open beside chat and Ask drop the file where the Bot is', async ({ page, env, theme }) => {
    const { bot, tile } = await open(page, env, `QL Ask ${theme}`)
    await tile('a-brief').click()
    await page.getByRole('button', { name: 'Open beside chat' }).click()
    await expect(dlg(page)).toHaveCount(0)
    await expect(page.locator('.top-rail .bs-tab.on [role="tab"]')).toHaveAttribute('aria-label', /a-brief/)
    await page.locator('.rail').getByRole('button', { name: 'Library', exact: true }).click()
    await page.locator('.lib-rail .lib-row', { hasText: bot.name }).click()
    await tile('d-notes').click()
    await shot(page, theme, '05-actions')
    await page.getByRole('button', { name: `Ask ${bot.name} about this` }).click()
    await expect(dlg(page)).toHaveCount(0)
    await expect(page.getByTestId('chat-identity').filter({ hasText: bot.name })).toBeVisible() // the Bot's Main chat opens beside the file from the first step
    await expect(page.locator('.composer .attachment.doc, .attachments .attachment.doc').first()).toHaveAttribute('title', /d-notes\.txt/)
  })

  test('Delete asks first, then the list closes up around the file', async ({ page, env, theme }) => {
    const { tile } = await open(page, env, `QL Delete ${theme}`)
    await tile('c-venue').click()
    await expect(counter(page)).toHaveText('2 of 4')
    await dlg(page).getByRole('button', { name: 'Delete', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: /to Trash\?/ })
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape') // closes the confirm only
    await expect(confirm).toHaveCount(0)
    await expect(dlg(page)).toBeVisible()
    await dlg(page).getByRole('button', { name: 'Delete', exact: true }).click()
    await confirm.getByRole('button', { name: 'Move to Trash' }).click()
    await expect(page.locator('.lib-grid > .lib-card')).toHaveCount(3)
    await expect(dlg(page)).toBeVisible()
    await expect(counter(page)).toHaveText(/\d of 3/)
    await expect(page.locator('.ql-name')).not.toHaveText('c-venue.png')
  })
})
