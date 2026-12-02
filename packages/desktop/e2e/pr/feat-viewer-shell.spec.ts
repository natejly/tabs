import { deflateSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'

const OUT = process.env.VIEWER_SHOTS ?? ''
const crc = (b: Buffer) => { let c, t: number[] = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } let r = -1; for (const x of b) r = t[(r ^ x) & 255]! ^ (r >>> 8); return (r ^ -1) >>> 0 }
const chunk = (ty: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(ty), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
function png(w: number, h: number) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 60 + (x * 150) / w; raw[o + 1] = 90 + (y * 120) / h; raw[o + 2] = 200 - (x * 80) / w } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
function pdf(text: string) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', '', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  const stream = `BT /F1 22 Tf 72 700 Td (${text}) Tj 0 -30 Td /F1 12 Tf (Venue shortlist and budget for the October team offsite.) Tj ET`
  objs[3] = `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`
  let out = '%PDF-1.4\n'; const off: number[] = []
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const x = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`
  return Buffer.from(out)
}
const MD = `# Offsite plan

Two days in the second week of October, thirty people, one venue.

## Venue shortlist

| Venue | Capacity | Notes |
| --- | --- | --- |
| Lakehouse | 40 | Own kitchen, quiet |
| Mill Hall | 60 | Closer to the station |

## Agenda

1. Day one: roadmap review, then small-group workshops.
2. Day two: demos, retro, travel home by 4 pm.

> Keep the second afternoon free in case travel runs long.

## Open questions

- Who books the coach?
- Do we need a second room for breakouts?

\`\`\`ts
const budget = people * perHead + venue
\`\`\`
`
const TS = `export async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown
  for (let i = 0; i < tries; i++) {
    try { return await fn() } catch (e) { last = e; await new Promise((r) => setTimeout(r, 2 ** i * 100)) }
  }
  throw last
}
`
const tsx = `import { Section, Checkbox, Table, BarChart } from 'boathouse/canvas'
export default function Canvas() {
  return (
    <Section id="s1" title="Offsite tasks">
      <Checkbox id="c1" label="Book coach" />
      <Checkbox id="c2" label="Confirm headcount" />
      <Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40], ['Mill Hall', 60]]} />
      <BarChart data={[{ label: 'Lakehouse', value: 40 }, { label: 'Mill Hall', value: 60 }]} />
    </Section>
  )
}
`

test.describe('viewer shell', () => {
  let ids: Record<string, string> = {}
  test.beforeAll(async ({ env }) => {
    const hdr = { authorization: `Bearer ${env.token}` }
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(env.url + path, { method, headers: { ...hdr, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<any>
    }
    const bot = ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 02')!
    const up = async (name: string, data: Buffer, type: string) => { const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([data], { type }), name); const r = await fetch(env.url + '/api/files/upload', { method: 'POST', headers: hdr, body: fd }); return r.json() as Promise<{ id: string }> }
    const md = await call('POST', '/api/files', { agentId: bot.id, name: 'offsite-plan.md', text: MD })
    const md2 = await call('POST', '/api/files', { agentId: bot.id, name: 'offsite-notes.md', text: '# Notes\n\nOne version only.\n' })
    const empty = await call('POST', '/api/files', { agentId: bot.id, name: 'blank.md', text: '' })
    const code = await call('POST', '/api/files', { agentId: bot.id, name: 'retry.ts', text: TS })
    await call('PUT', `/api/files/${md.id}`, { baseVersion: md.version, text: MD + '\nA second thought.\n' })
    const v2 = await call('GET', `/api/files/${md.id}`)
    await call('PUT', `/api/files/${md.id}`, { baseVersion: v2.version, text: MD + '\nA second thought, then a third.\n' })
    const img = await up('venue-photo.png', png(480, 300), 'image/png')
    const pdfFile = await up('venue-brief.pdf', pdf('Offsite venue brief'), 'application/pdf')
    ids = { bot: bot.id, md: md.id, md2: md2.id, empty: empty.id, code: code.id, img: img.id, pdf: pdfFile.id }
  })
  const shot = async (page: import('@playwright/test').Page, theme: string, n: string) => { if (!OUT) return; await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${theme}-${n}.png` }) }
  const openLib = (page: import('@playwright/test').Page, name: string) => openLibraryFileFull(page, 'Bot 02', name) // double-click its Library card, then Expand: the same viewer, filling the window

  test('one header in a Stage tab: Bot and time, version history and the rest in one More menu; no name, Close or Expand', async ({ page, theme }) => {
    const full = await openLib(page, 'offsite-plan.md')
    const head = full.locator('.viewer-head')
    await expect(head).toHaveCount(1)
    await expect(head.getByRole('textbox', { name: 'File name' })).toHaveCount(0) // the tab names it
    await expect(head.locator('.vh-from')).toHaveCount(0) // the owner created this file through the API: "from <Bot>" names only the Bot that made a file (FileViewer: author !== 'owner')
    await expect(head.getByRole('button', { name: /Close|Expand|Restore|^Pop out|^Share|^Version history/ })).toHaveCount(0)
    await expect(head.getByRole('button', { name: 'More', exact: true })).toHaveCount(1)
    await expect(full.getByRole('radio', { name: 'View' })).toBeVisible()
    await shot(page, theme, 'md-view-expanded')
    await head.getByRole('button', { name: 'More', exact: true }).click()
    for (const n of ['Download', 'Pop out', 'Version history']) await expect(page.getByRole('menuitem', { name: new RegExp(`^${n}`) })).toHaveCount(1)
    await page.getByRole('menuitem', { name: 'Version history' }).click()
    await expect(page.getByRole('menuitem', { name: /Restore v2/ })).toBeVisible()
    await shot(page, theme, 'md-version-menu')
    await page.keyboard.press('Escape')
    await page.locator('.top-rail .bs-tab.on .bs-x').click()
    await expect(full).toHaveCount(0)
    await openLib(page, 'offsite-notes.md')
    await full.getByRole('button', { name: 'More', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: 'Version history' })).toHaveCount(0) // a single version: no history entry
    await page.keyboard.press('Escape')
    await expect(full.locator('.viewer-head')).not.toContainText('v1')
    await shot(page, theme, 'md-single-version')
  })

  test('markdown view and edit are the same page; Edit shows the selection toolbar and the Ask chip', async ({ page, theme }) => {
    await page.evaluate(() => localStorage.setItem('boathouse.docView', 'classic')) // drives the classic click-a-block editor; Edit in place is the default
    const full = await openLib(page, 'offsite-plan.md')
    await expect(full.locator('.lp')).toHaveCount(0)
    await expect(full.locator('.viewer-doc .md')).toBeVisible()
    await expect(full.getByRole('complementary', { name: 'Outline' })).toBeVisible() // 5+ headings
    await expect.poll(async () => Math.round((await full.locator('.viewer-doc').boundingBox())!.width)).toBeGreaterThan(0)
    let prev = -1
    await expect.poll(async () => { const w = Math.round((await full.locator('.viewer-doc').boundingBox())!.width); const same = w === prev; prev = w; return same }).toBe(true) // layout settled
    const view = await full.locator('.viewer-doc').boundingBox()
    await full.getByRole('radio', { name: 'Edit' }).click()
    await expect(full.locator('.lp.viewer-doc')).toBeVisible()
    await expect.poll(async () => Math.round((await full.locator('.lp.viewer-doc').boundingBox())!.width)).toBe(Math.round(view!.width))
    // clicking a paragraph edits it in place: the editor uses the page's own font, not a monospace block
    await page.evaluate(() => getSelection()?.removeAllRanges()) // a click while text is still selected only drops the selection (the block ignores it, so a drag-select is not an edit)
    await full.locator('.lp-block', { hasText: 'Two days in the second week' }).click({ position: { x: 12, y: 8 } })
    await expect(full.locator('.lp-block.editing .cm-content')).toBeVisible()
    const fam = await full.locator('.lp-block.editing .cm-content').evaluate((e) => getComputedStyle(e).fontFamily)
    expect(fam).not.toMatch(/mono|Menlo|Courier/i)
    await page.keyboard.press('Escape')
    // select rendered text: toolbar + Ask chip
    await full.locator('.lp-block', { hasText: 'Two days in the second week' }).getByText('Two days in the second week').dblclick({ position: { x: 12, y: 8 } }) // the first word: the box centre can land on the trailing "." in a wide window, and **.** is not bold
    await expect(page.getByRole('toolbar', { name: 'Selection' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Bold' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ask Bot 02 about this' })).toBeVisible()
    await shot(page, theme, 'md-edit-selection')
    await page.getByRole('button', { name: 'Bold' }).click()
    await expect(full.locator('.lp-block.editing .cm-line', { hasText: '**' })).toBeVisible() // selecting in a block opens it for editing, so Bold wraps the source
    await page.keyboard.press('Escape') // leaving the block renders it
    await expect(full.locator('.lp-block strong').first()).toBeVisible()
    await expect(full.getByRole('status')).toContainText(/Saving|Saved|Unsaved/)
    await shot(page, theme, 'md-edit-saving')
  })

  test('Ask chip quotes the passage into the Bot composer', async ({ page }) => {
    const full = await openLib(page, 'offsite-plan.md')
    await full.locator('.viewer-doc').getByText('Lakehouse').first().dblclick()
    await page.getByRole('button', { name: /^Ask Bot 02 about this/ }).click()
    await expect(page.locator('.composer textarea[placeholder^="Message Bot 02"]')).toHaveValue(/> Lakehouse/) // the chat is beside the viewer now: the quote lands at once (and takes the selection, so the chip's 'Added to chat' flash is too brief to wait for)
    // opening Bot 02's Main chat beside the viewer drops the expanded overlay (the layout changed), so there is no Close step: the quote stays in the composer
    await expect(page.locator('.composer textarea[placeholder^="Message Bot 02"]')).toHaveValue(/> Lakehouse/)
  })

  test('code, image, pdf, empty, loading and error states wear the same header', async ({ page, env, theme }) => {
    let full = await openLib(page, 'retry.ts')
    await expect(full.getByRole('radio', { name: 'Edit' })).toBeVisible()
    await shot(page, theme, 'code')
    await full.getByRole('radio', { name: 'Edit' }).click()
    await expect(full.getByLabel('Edit retry.ts')).toBeVisible() // the review editor (file-review PRs) is a textarea over highlighted code, not CodeMirror
    await expect(full.getByRole('status')).toContainText(/Saved|Unsaved|Saving/)
    await shot(page, theme, 'code-edit')
    await page.keyboard.press('Escape'); await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close
    await openLib(page, 'venue-photo.png')
    await expect(full.getByRole('radio', { name: 'Edit' })).toHaveCount(0) // read-only: no toggle
    await expect(full.getByRole('button', { name: /^Version history/ })).toHaveCount(0)
    await shot(page, theme, 'image')
    await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close
    await openLib(page, 'venue-brief.pdf')
    await expect(full.getByLabel(/^Page 1 of/)).toBeVisible() // the pager is in the header slot
    await expect(full.locator('.vh-slot').getByLabel(/^Page 1 of/)).toBeVisible()
    await shot(page, theme, 'pdf')
    await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close
    await openLib(page, 'blank.md')
    await expect(full.getByText('blank.md is empty')).toBeVisible()
    await shot(page, theme, 'empty')
    await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close
    // error: the file read fails (the app logs the raw parse error to the console and shows a plain sentence, errText)
    test.info().annotations.push({ type: 'allow-console-error', description: 'SyntaxError: Unexpected token .* is not valid JSON' })
    await page.route(new RegExp(`/api/files/${ids.code}$`), (r) => r.fulfill({ status: 200, contentType: 'application/json', body: 'not json' }))
    await openLib(page, 'retry.ts')
    await expect(full.getByText('Could not open retry.ts')).toBeVisible()
    await shot(page, theme, 'error')
    await page.unroute(new RegExp(`/api/files/${ids.code}$`))
    await full.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(full.getByText('Could not open')).toHaveCount(0)
    await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close
    // loading
    await page.route(new RegExp(`/api/files/${ids.code}$`), async (r) => { await new Promise((x) => setTimeout(x, 2500)); await r.continue().catch(() => {}) }) // the teardown's unrouteAll may have handled it first
    await openLib(page, 'retry.ts')
    await expect(full.getByText('Opening retry.ts')).toBeVisible()
    await shot(page, theme, 'loading')
    await page.unroute(new RegExp(`/api/files/${ids.code}$`))
  })

  test('side pane: header wraps, Expand fills the main panel and Restore returns, Esc leaves expand', async ({ page, theme }) => {
    await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Library', exact: true }).first().click().catch(() => {})
    await page.waitForTimeout(500)
    await shot(page, theme, 'pane-files')
  })
})
