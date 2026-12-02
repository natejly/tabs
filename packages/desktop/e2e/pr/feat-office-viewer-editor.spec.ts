import { createServer, type Server } from 'node:http'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { makeDocx, makePptx, makeXlsx } from '../../src/test/officeFixtures'

const OUT = process.env.OFFICE_SHOTS ?? ''
const BOT = 'Bot 02'

test.describe('office viewer and editor', () => {
  let ids: Record<string, string> = {}
  let tracker: Server
  let hits: string[] = []
  let env_: { url: string; token: string }
  const api = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(env_.url + path, { ...init, headers: { authorization: `Bearer ${env_.token}`, ...(init.headers ?? {}) } })
    if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${r.status} ${await r.text()}`)
    return r
  }

  test.beforeAll(async ({ env }) => {
    env_ = env
    tracker = createServer((req, res) => { hits.push(req.url ?? ''); res.writeHead(200, { 'content-type': 'image/png' }); res.end() })
    await new Promise<void>((ok) => tracker.listen(0, '127.0.0.1', ok))
    const trackerUrl = `http://127.0.0.1:${(tracker.address() as { port: number }).port}/pixel.png`
    const bot = ((await (await api('/api/agents')).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
    const up = async (name: string, data: Uint8Array) => {
      const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([data]), name)
      return (await (await api('/api/files/upload', { method: 'POST', body: fd })).json()) as { id: string }
    }
    ids = {
      xlsx: (await up('sales.xlsx', makeXlsx())).id,
      docx: (await up('report.docx', await makeDocx({ link: 'https://example.com/docs' }))).id,
      evil: (await up('tracking.docx', await makeDocx({ externalImage: trackerUrl }))).id,
      pptx: (await up('deck.pptx', await makePptx())).id,
    }
  })
  test.afterAll(async () => { await new Promise((ok) => tracker.close(ok)) })

  const shot = async (page: import('@playwright/test').Page, theme: string, n: string) => { if (!OUT) return; await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${theme}-${n}.png` }) }
  const closeTab = async (page: import('@playwright/test').Page) => { await page.locator('.top-rail .bs-tab.on .bs-x').click() }
  const blobBytes = async (id: string) => new Uint8Array(await (await (await api(`/api/files/${id}/blob`)).blob()).arrayBuffer())

  test('xlsx opens as a grid: tabs, formatted values, formula cached values', async ({ page, theme }) => {
    const pane = await openLibraryFileFull(page, BOT, 'sales.xlsx')
    await expect(pane.getByRole('tab', { name: 'Sales' })).toBeVisible()
    await expect(pane.getByRole('tab', { name: 'Notes' })).toBeVisible()
    await expect(pane.getByRole('gridcell', { name: 'North', exact: true })).toBeVisible()
    await expect(pane.getByRole('gridcell', { name: '$2.50', exact: true })).toBeVisible() // number format applied
    await expect(pane.getByRole('gridcell', { name: '2026-01-15', exact: true })).toBeVisible() // date format applied
    await expect(pane.getByRole('gridcell', { name: '$30.00', exact: true })).toBeVisible() // formula D2 shows its cached value
    await pane.getByRole('gridcell', { name: '$30.00', exact: true }).click()
    await expect(pane.getByRole('textbox', { name: 'Formula bar' })).toHaveValue('=B2*C2')
    await shot(page, theme, 'xlsx-view')
    await pane.getByRole('tab', { name: 'Notes' }).click()
    await expect(pane.getByRole('gridcell', { name: 'Second sheet text', exact: true })).toBeVisible()
    await closeTab(page)
  })

  test('xlsx: edit a cell, Save makes a new version, styles part untouched, reopen shows it', async ({ page, theme }) => {
    const before = await blobBytes(ids.xlsx!)
    const pane = await openLibraryFileFull(page, BOT, 'sales.xlsx')
    await pane.getByRole('gridcell', { name: '12', exact: true }).dblclick()
    await pane.getByLabel('Edit B2').fill('20')
    await page.keyboard.press('Enter')
    await expect(pane.getByRole('status').filter({ hasText: 'Unsaved changes' })).toBeVisible()
    await expect(pane.getByRole('gridcell', { name: '$50.00', exact: true })).toBeVisible() // D2 = B2*C2 recalculated
    await shot(page, theme, 'xlsx-edited')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(pane.getByRole('status').filter({ hasText: 'Saved as a new version' })).toBeVisible()
    // server side: a new version exists and the earlier bytes are still restorable
    const versions = (await (await api(`/api/files/${ids.xlsx}/versions`)).json()) as { version: number }[]
    expect(versions.length).toBeGreaterThanOrEqual(2)
    const after = await blobBytes(ids.xlsx!)
    const wb = XLSX.read(after, { type: 'array' })
    expect(wb.Sheets.Sales!.B2!.v).toBe(20)
    expect(wb.Sheets.Sales!.D2!.v).toBe(50)
    const [a, b] = await Promise.all([JSZip.loadAsync(before), JSZip.loadAsync(after)])
    expect(await b.file('xl/styles.xml')!.async('string')).toBe(await a.file('xl/styles.xml')!.async('string'))
    await closeTab(page)
    // back to the Library tab (still open in the rail), then open the card again
    await page.locator('.top-rail .bs-tab', { hasText: 'Library' }).click()
    await page.getByRole('region', { name: 'Library files' }).locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^sales\.xlsx$/ }) }).getByRole('button').first().dblclick()
    const again = page.getByRole('group', { name: new RegExp(`^${BOT} (file|tile)$`) }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last()
    await expect(again.getByRole('gridcell', { name: '20', exact: true })).toBeVisible()
    // history: restoring v1 brings the original bytes back (as a new version)
    const first = versions[versions.length - 1]!.version
    await api(`/api/files/${ids.xlsx}/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: first }) })
    expect(XLSX.read(await blobBytes(ids.xlsx!), { type: 'array' }).Sheets.Sales!.B2!.v).toBe(12)
    await closeTab(page)
  })

  test('docx renders with layout: heading, bold run, table; link text present', async ({ page, theme }) => {
    const pane = await openLibraryFileFull(page, BOT, 'report.docx')
    const doc = pane.locator('[data-office="docx"]')
    await expect(doc.getByText('Quarterly report')).toBeVisible()
    await expect(doc.getByText('Lakehouse')).toBeVisible()
    await expect(doc.getByText('Visit the site')).toBeVisible()
    const weight = await doc.getByText('Boldwords').evaluate((e) => Number(getComputedStyle(e).fontWeight))
    expect(weight).toBeGreaterThanOrEqual(700)
    await shot(page, theme, 'docx-view')
    await closeTab(page)
  })

  test('a docx with an external image: the image is never fetched', async ({ page, theme }) => {
    hits = []
    const pane = await openLibraryFileFull(page, BOT, 'tracking.docx')
    await expect(pane.locator('[data-office="docx"]').getByText('Quarterly report')).toBeVisible()
    await expect(pane.getByText(/1 external image blocked/i)).toBeVisible()
    await page.waitForTimeout(1500)
    expect(hits).toEqual([])
    await shot(page, theme, 'docx-external-image')
    await closeTab(page)
  })

  test('pptx shows the slide count, a strip and the slide text', async ({ page, theme }) => {
    const pane = await openLibraryFileFull(page, BOT, 'deck.pptx')
    const deck = pane.locator('[data-office="pptx"]')
    await expect(deck).toHaveAttribute('data-slide-count', '3')
    for (const n of [1, 2, 3]) await expect(deck.getByLabel(`Slide ${n}`, { exact: true })).toBeVisible()
    await expect(pane.getByText('Kickoff').first()).toBeVisible()
    await shot(page, theme, 'pptx-view')
    await deck.getByLabel('Slide 2', { exact: true }).click()
    await expect(pane.getByText('Roadmap review and workshops').first()).toBeVisible()
    await closeTab(page)
  })
})
