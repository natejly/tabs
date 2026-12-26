import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { Locator, Page } from '@playwright/test'
import { boxOf, deleteBotsItCreates, expect, expectInside, openBotChat, SHOWN_CHAT, stubApi, test } from '../fixtures'
import { openLibraryFile, openLibraryTab } from '../library'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'
import { gotoUrl, openNewTab } from '../stage'
import { makeXlsx } from '../../src/test/officeFixtures'

// The Library, its viewers, Quick Look, Trash, downloads and the picture viewer: nothing covers a button, names are readable, rows keep their height, and what opens is in the middle.
const BOT = 'Library Look'
const LONG = 'the-complete-guide-to-mooring-inspection-and-repair.txt'
let ids: Record<string, string> = {}
let srv: Server, port = 0

const chunk = (type: string, d: Buffer) => {
  const len = Buffer.alloc(4), sum = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), d])
  len.writeUInt32BE(d.length); sum.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, sum])
}
function png(w: number, h: number): Buffer {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, (_, x) => Buffer.from([70, 120 + Math.round((x / w) * 80), 150])))])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
function wav(): Buffer {
  const n = 8000, b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  return b
}
function pdf(): Buffer {
  const s = 'BT /F1 22 Tf 72 700 Td (Spring survey) Tj ET'
  const page = (c: number) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${c} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[4 0 R 5 0 R]/Count 2>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', page(6), page(6), `<</Length ${s.length}>>\nstream\n${s}\nendstream`]
  let out = '%PDF-1.4\n'; const at: number[] = []
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const x = out.length
  return Buffer.from(`${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`)
}

deleteBotsItCreates()
test.beforeAll(async ({ env }) => {
  const h = { authorization: `Bearer ${env.token}` }, json = { ...h, 'content-type': 'application/json' }
  const bot = await (await fetch(`${env.url}/api/agents`, { method: 'POST', headers: json, body: JSON.stringify({ name: BOT }) })).json() as { id: string }
  ids = {}
  const files: [string, string | Buffer][] = [
    ['plan.md', '# Plan\n\nForty one moorings, two boats.\n'], ['pending.ts', 'export const pending = 6\n'],
    ['moorings.csv', 'Mooring,Zone,Depth (m),Checked\nM01,Visitor pontoon,2.0,2026-03-03\nM02,North wall,2.4,2026-03-04\n'],
    ['dawn.png', png(1200, 800)], ['survey.pdf', pdf()], ['budget.xlsx', Buffer.from(makeXlsx())], ['interview.wav', wav()],
    ['walkthrough.webm', Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(60)])], ['minutes.doc', Buffer.from('d0cf11e0a1b11ae100000000', 'hex')],
  ]
  for (const [name, data] of files) {
    const f = new FormData()
    f.set('agentId', bot.id); f.set('file', new File([typeof data === 'string' ? data : new Uint8Array(data)], name))
    const r = await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: h, body: f })
    expect(r.ok, `${name}: ${r.status}`).toBe(true)
    ids[name] = (await r.json() as { id: string }).id
  }
  srv = createServer((req, res) => {
    if (req.url === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Files</title><a id="done" href="/done">done</a> <a id="slow" href="/slow">slow</a>'); return }
    const slow = req.url === '/slow'
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${slow ? 'survey-archive-spring-2026-all-photos.zip' : LONG}"`, 'content-length': slow ? '4000000' : '2000' })
    if (slow) res.write(Buffer.alloc(40_000)); else res.end(Buffer.alloc(2000, 65)) // the slow one never ends: it is cancelled
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.closeAllConnections(); srv.close() })

const card = (pane: Locator, name: string) => pane.locator('.lib-card', { hasText: name })
/** Whether the middle of an element is what the pointer would hit there. */
const onTop = (l: Locator) => l.evaluate((e) => { const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && e.contains(hit) })
const css = (l: Locator, ...names: string[]) => l.evaluate((e, ns) => { const s = getComputedStyle(e); return ns.map((n) => s.getPropertyValue(n)) }, names)
const sideways = (l: Locator) => l.evaluate((e) => e.scrollWidth - e.clientWidth)
/** How far the middle of `inner` is from the middle of `outer`. */
const offCentre = async (inner: Locator, outer: Locator) => {
  const a = await boxOf(inner), b = await boxOf(outer)
  return Math.max(Math.abs(a.x + a.width / 2 - b.x - b.width / 2), Math.abs(a.y + a.height / 2 - b.y - b.height / 2))
}
/** The box of an element once it has stopped moving: a dialog is still growing just after it opens. */
async function settled(l: Locator): Promise<Awaited<ReturnType<typeof boxOf>>> {
  let last = await boxOf(l)
  await expect(async () => { await l.page().waitForTimeout(120); const was = last; last = await boxOf(l); expect(last).toEqual(was) }).toPass()
  return last
}
const photo = (page: Page, project: string, name: string) => page.screenshot({ path: shotPath('design-library', `${name}-${project}.png`) })

test('toolbar: the groups start under the search field and never cover a button', async ({ page }, info) => {
  const pane = await openLibraryTab(page, BOT)
  await expect(pane.locator('.lib-card')).toHaveCount(9)
  const chips = pane.getByRole('group', { name: 'Category' })
  await expect(chips.getByRole('button')).toHaveCount(6)
  const strip = await boxOf(chips), first = await boxOf(pane.getByRole('button', { name: 'New note', exact: true }))
  expect(strip.x + strip.width, 'the groups end before the buttons').toBeLessThanOrEqual(first.x + 1)
  expect(Math.abs(strip.x - (await boxOf(pane.getByPlaceholder('Search library'))).x), 'same left edge as the search field').toBeLessThanOrEqual(1)
  for (const name of ['New note', 'New folder', 'Upload', 'Trash']) {
    const b = pane.getByRole('button', { name, exact: true })
    await expectInside(b, pane, `${name} is inside the pane`)
    expect(await onTop(b), `${name} is on top`).toBe(true)
  }
  expect(await sideways(pane), 'no sideways scroll').toBeLessThanOrEqual(0)
  await photo(page, info.project.name, 'toolbar')
})

test('cards: the focus ring goes round the card, a sound has its label clear of the bars, a double click selects no text', async ({ page }, info) => {
  const pane = await openLibraryTab(page, BOT)
  const wave = card(pane, 'interview.wav').locator('.lib-wave')
  const label = await boxOf(wave.locator('b')), tops = await wave.locator('i').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))
  expect(Math.min(...tops), 'the bars start below the label').toBeGreaterThanOrEqual(label.y + label.height - 1)
  await expect(card(pane, 'walkthrough.webm').locator('.lib-fallback'), 'a video is not drawn as a sound').toBeVisible()
  const plan = card(pane, 'plan.md')
  await plan.getByRole('button').first().focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab') // a ring shows only for the keyboard
  const ringed = pane.locator('.lib-card:has(.lib-card-main:focus-visible)')
  await expect(ringed).toHaveCount(1)
  expect(await css(ringed, 'outline-style', 'outline-width')).toEqual(['solid', '3px'])
  expect(await css(ringed.locator('.lib-card-main'), 'outline-style'), 'one ring, not two').toEqual(['none'])
  await photo(page, info.project.name, 'card-focus')
  await plan.getByRole('button').first().dblclick()
  await expect(page.locator('.stage-item:not(.kept) .viewer-head')).toBeVisible()
  expect(await page.evaluate(() => String(getSelection())), 'nothing is marked blue').toBe('')
})

test('list: nothing is selected at first and the row under the pointer answers', async ({ page }, info) => {
  const pane = await openLibraryTab(page, BOT)
  await pane.getByRole('radio', { name: 'List' }).click()
  const rows = pane.getByRole('option')
  await expect(rows).toHaveCount(9)
  await expect(pane.getByRole('option', { selected: true })).toHaveCount(0)
  const row = pane.locator('.lib-lrow', { hasText: 'plan.md' }), other = pane.locator('.lib-lrow', { hasText: 'pending.ts' })
  await row.hover()
  await expect.poll(async () => (await css(row, 'background-color'))[0] !== (await css(other, 'background-color'))[0], { message: 'the hovered row has its own colour' }).toBe(true)
  await photo(page, info.project.name, 'list-hover')
  await pane.getByRole('radio', { name: 'Grid' }).click()
})

test('Quick Look: a whole picture, real PDF pages, and a footer in one style', async ({ page }, info) => {
  const pane = await openLibraryTab(page, BOT), ql = page.locator('.ql-panel')
  await card(pane, 'dawn.png').getByRole('button').first().click()
  const img = ql.locator('.ql-img')
  await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1200)
  await expectInside(img, ql.locator('.ql-stage'), 'the whole picture is inside its stage')
  expect(await ql.locator('.ql-name').evaluate((e) => e.scrollHeight - e.clientHeight), 'the title is not cut').toBeLessThanOrEqual(0)
  const open = ql.getByRole('button', { name: 'Open in new tab' }), ask = ql.getByRole('button', { name: /^Ask / })
  for (const b of [open, ask, ql.getByRole('button', { name: 'Download' }), ql.getByRole('button', { name: 'Move to Trash' })]) {
    await expectInside(b, ql, 'a footer button is inside the panel')
    expect(await onTop(b), 'a footer button is on top').toBe(true)
  }
  expect(await css(ask, 'color', 'background-color'), 'Ask looks like its neighbour').toEqual(await css(open, 'color', 'background-color'))
  await photo(page, info.project.name, 'quicklook-picture')
  await page.keyboard.press('Escape')
  await expect(ql).toHaveCount(0)
  await card(pane, 'survey.pdf').getByRole('button').first().click()
  await expect(ql.locator('canvas').first(), 'the pages are drawn').toBeVisible()
  await expect(ql).toContainText('1 / 2')
  await expectInside(ql.getByRole('button', { name: 'Move to Trash' }), ql, 'the footer stays')
  await photo(page, info.project.name, 'quicklook-pdf')
  await page.keyboard.press('Escape')
})

test('viewers: a video, a sound and a message sit in the middle', async ({ page }, info) => {
  for (const [name, sel] of [['walkthrough.webm', 'video'], ['interview.wav', 'audio'], ['minutes.doc', '.ql-none']] as const) {
    const view = await openLibraryFile(page, BOT, name), body = view.locator('.file-body')
    const what = view.locator(sel)
    if (sel === '.ql-none' && !(await what.waitFor({ timeout: 6000 }).then(() => true, () => false))) continue // this computer can draw a .doc
    await expect(what).toBeVisible()
    if (sel === '.ql-none') { // the message fills the page: its own text is what is centred
      const t = await boxOf(what.locator('button').first()), b = await boxOf(body)
      expect(Math.abs(t.x + t.width / 2 - b.x - b.width / 2), 'the message is centred').toBeLessThanOrEqual(2)
      expect(t.y - b.y, 'and not at the top').toBeGreaterThan(b.height / 4)
    } else expect(await offCentre(what, body), `${name} is centred`).toBeLessThanOrEqual(2)
    await photo(page, info.project.name, `viewer-${sel.replace(/\W/g, '')}`)
  }
})

test('sheet: the cell editor covers its own cell, not the row', async ({ page }, info) => {
  const view = await openLibraryFile(page, BOT, 'budget.xlsx'), frame = view.locator('.xl-frame')
  await frame.waitFor(); await frame.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('F2')
  const edit = frame.getByRole('textbox', { name: /^Edit / })
  await expect(edit).toBeFocused()
  const [w, cell] = await edit.evaluate((e) => [e.getBoundingClientRect().width, parseFloat((e as HTMLElement).style.minWidth)])
  expect(w!, 'about as wide as the cell').toBeLessThanOrEqual(cell! + 24)
  const was = await edit.inputValue()
  await page.keyboard.type(' and a much longer note that runs on past the end of the cell and then on past the edge of the window as well, all in one line')
  await expectInside(edit, frame, 'long text stays in the sheet')
  await photo(page, info.project.name, 'sheet-editor')
  await page.keyboard.press('Escape') // Escape drops what was typed and changes nothing
  await expect(edit).toHaveCount(0)
  await page.keyboard.press('F2')
  await expect(edit).toHaveValue(was)
  await page.keyboard.press('Escape')
})

test('Trash: one row on top, quiet buttons, and the way back gives the focus back', async ({ page, env }, info) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bot = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]).find((b) => b.name === BOT)!
  const f = await (await fetch(`${env.url}/api/files`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, path: 'old/gone.md', text: '# Gone' }) })).json() as { id: string }
  await fetch(`${env.url}/api/files/${f.id}`, { method: 'DELETE', headers: h })
  const pane = await openLibraryTab(page, BOT)
  await pane.getByRole('button', { name: 'Trash', exact: true }).click()
  const back = pane.getByRole('button', { name: 'Back to files' })
  await expect(back).toBeFocused()
  await expect(pane.getByRole('heading', { name: 'Trash' })).toBeVisible()
  await expect(pane.getByPlaceholder('Search library')).toHaveCount(0)
  await expect(pane.getByText('deleted for good in 30 days').first()).toBeVisible()
  const [restore, forever] = [pane.getByRole('button', { name: /^Restore/ }).first(), pane.getByRole('button', { name: /^Delete forever/ }).first()]
  expect(await css(forever, 'color'), 'no red button in a row').toEqual(await css(restore, 'color'))
  await photo(page, info.project.name, 'trash')
  await back.click()
  await expect(pane.getByRole('button', { name: 'Trash', exact: true })).toBeFocused()
})

test('a Library that cannot load says so in words and loads on Retry', async ({ page, boot }, info) => {
  let down = true
  await stubApi(page, /^\/api\/library/, () => (down ? { status: 500, json: { error: 'The disk is not answering' } } : undefined))
  await boot()
  const pane = await openLibraryTab(page, BOT)
  await expect(pane.getByText('Could not load the Library.')).toBeVisible()
  await expect(pane.getByText('The disk is not answering')).toBeVisible()
  await photo(page, info.project.name, 'load-failed')
  down = false
  await pane.getByRole('button', { name: /^(Retry|Try again)$/ }).click()
  await expect(pane.locator('.lib-card')).toHaveCount(9)
  await expect(pane.getByText('Could not load the Library.')).toHaveCount(0)
})

test('downloads: names are readable, late buttons come on hover, a cancelled row is as tall as the others', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const dir = mkdtempSync(join(tmpdir(), 'design-library-'))
  const was = await env.app.evaluate(({ app }, d: string) => { const p = app.getPath('downloads'); app.setPath('downloads', d); return p }, dir)
  try {
    await openBotChat(page, BOT)
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/`)
    const click = (id: string) => env.app.evaluate(async ({ webContents }, a: { port: number; id: string }) => {
      for (let i = 0; i < 80; i++) {
        const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && !x.isDestroyed() && x.getURL().includes(`:${a.port}/`))
        if (w && await w.executeJavaScript(`!!document.getElementById('${a.id}')`, true).catch(() => false)) { await w.executeJavaScript(`document.getElementById('${a.id}').click()`, true); return true }
        await new Promise((r) => setTimeout(r, 250))
      }
      return false
    }, { port, id })
    expect(await click('done')).toBe(true); expect(await click('slow')).toBe(true)
    const panel = page.getByRole('dialog', { name: 'Downloads' })
    if (!(await panel.waitFor({ timeout: 8000 }).then(() => true, () => false))) await page.locator('.stage-item[data-kind="web"]:not(.kept)').getByRole('button', { name: /^Downloads/ }).click() // a new download opens it by itself
    const done = panel.locator('.dl-row', { hasText: LONG }), slow = panel.locator('.dl-row', { hasText: 'survey-archive' })
    await expect(done).toHaveClass(/is-done/)
    const cancel = slow.getByRole('button', { name: /^Cancel/ })
    await page.mouse.move(2, 2)
    const at = await boxOf(cancel)
    expect(await onTop(cancel), 'a running download can always be stopped').toBe(true)
    await slow.hover()
    await expect.poll(async () => Number((await css(slow.getByRole('button', { name: /^More for / }), 'opacity'))[0])).toBe(1)
    expect(await boxOf(cancel), 'Cancel stays under the pointer').toEqual(at)
    await cancel.click()
    await expect(slow).toHaveClass(/is-cancelled/)
    await page.mouse.move(2, 2)
    const late = done.getByRole('button', { name: /^Show / }), name = done.locator('.dl-name')
    await expect.poll(async () => Number((await css(late, 'opacity'))[0])).toBe(0)
    const h = (await boxOf(done)).height, w = (await boxOf(name)).width
    expect(w, 'the name has the row to itself').toBeGreaterThan((await boxOf(done)).width * 0.6)
    expect(Math.abs((await boxOf(slow)).height - h), 'a cancelled row is as tall as a finished one').toBeLessThanOrEqual(1)
    await photo(page, info.project.name, 'downloads')
    await done.hover()
    await expect.poll(async () => Number((await css(late, 'opacity'))[0])).toBe(1)
    expect(await onTop(late), 'the button is on top once it shows').toBe(true)
    expect(Math.abs((await boxOf(done)).height - h), 'the row keeps its height').toBeLessThanOrEqual(1)
    await photo(page, info.project.name, 'downloads-hover')
    await page.keyboard.press('Escape')
  } finally { srv.closeAllConnections(); await env.app.evaluate(({ app }, d: string) => app.setPath('downloads', d), was); rmSync(dir, { recursive: true, force: true }) }
})

test('a picture in a chat: the label on a drawing is short, and full size it has a bar on top and its arrow at the edge', async ({ page }, info) => {
  test.setTimeout(120_000)
  await openBotChat(page, BOT)
  const box = page.locator(`${SHOWN_CHAT} .composer:visible`).first()
  await box.locator('input[type="file"]').first().setInputFiles(['one.png', 'two.png'].map((name) => ({ name, mimeType: 'image/png', buffer: png(1200, 800) })))
  await page.locator('.annot-open').first().click()
  const canvas = page.getByTestId('img-annot-canvas'), c = await settled(canvas)
  await page.getByRole('radio', { name: 'Text' }).click()
  await page.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.3)
  const label = page.getByRole('textbox', { name: 'Label text' })
  await page.keyboard.type('Move')
  const l = await boxOf(label)
  expect(l.width, 'as wide as its words').toBeLessThan(c.width / 2)
  expect(Math.abs(l.x - c.x - c.width * 0.3), 'where the click was').toBeLessThanOrEqual(3)
  await photo(page, info.project.name, 'draw-label')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await box.locator('textarea').first().fill('Two pictures'); await box.locator('textarea').first().press('Enter')
  await page.locator(`${SHOWN_CHAT} .transcript img`).first().click()
  const lb = page.getByTestId('cc-lightbox'), size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  await expect(lb).toBeVisible()
  const bar = await boxOf(lb.locator('.cc-lb-bar'))
  expect([bar.x, bar.y, Math.round(bar.width)], 'the bar runs along the top').toEqual([0, 0, size.w])
  const alpha = await lb.evaluate((e) => { const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g)!; return m.length > 3 ? Number(m[3]) : 1 })
  expect(alpha, 'the chat does not show through').toBeGreaterThanOrEqual(0.9)
  const next = await boxOf(lb.getByRole('button', { name: /^Next / }))
  expect(size.w - next.x - next.width, 'the arrow is at the right edge').toBeLessThanOrEqual(24)
  expect(Math.abs(next.y + next.height / 2 - size.h / 2), 'and halfway down').toBeLessThanOrEqual(4)
  await photo(page, info.project.name, 'picture-viewer')
  await page.keyboard.press('Escape')
})

test('Library backup: the first step has its button, and one item is one item', async ({ page, boot }, info) => {
  let on = false
  const now = Date.now(), bots = [{ id: 'b0', name: 'Harbor' }]
  const item = { id: '1', type: 'file', path: 'rota.csv', title: 'rota.csv', size: 90, modified: now }
  await stubApi(page, /^\/api\/apps\/librarybackup/, ({ path }) => path.endsWith('/remote')
    ? { json: [{ scope: 'b0', kind: 'bot', name: 'Harbor', updatedAt: now, items: [item] }, { scope: 'c1', kind: 'crew', name: 'Harbour crew', updatedAt: now, items: [item, { ...item, id: '2' }] }] }
    : { json: on
      ? { config: { enabled: true, accountId: 'g1', bots: null, crews: true, schedule: 'daily' }, running: false, accounts: [{ id: 'g1', email: 'owner@example.org', label: 'Work', invalid: false, canWrite: true }], bots }
      : { config: { enabled: false, accountId: null, bots: null, crews: true, schedule: 'off' }, running: false, accounts: [], bots } })
  await boot()
  const sec = page.getByRole('region', { name: 'Library backup', exact: true })
  await openSettingsPage(page, 'Connections')
  await expect(sec.getByText('Connect a Google account first.')).toBeVisible({ timeout: 30_000 })
  await expect(sec.getByRole('button', { name: 'Open Google Workspace' })).toBeVisible()
  await sec.scrollIntoViewIfNeeded(); await photo(page, info.project.name, 'backup-off')
  on = true
  await boot()
  await openSettingsPage(page, 'Connections')
  await sec.getByRole('button', { name: 'Show what is in Drive' }).click()
  await expect(sec.getByText(/^1 item, /)).toBeVisible()
  await expect(sec.getByText(/^2 items, /)).toBeVisible()
  await photo(page, info.project.name, 'backup-on')
})
