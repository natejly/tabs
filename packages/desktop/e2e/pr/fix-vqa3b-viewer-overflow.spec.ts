import { expect, test } from '../fixtures'

const SHOT = process.env.SHOT_PREFIX ?? 'after'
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

// A PDF in the side pane: pager in the header, but Fit and Find sat in a third row of their own below it.
// QA 1113: obsolete since the viewer moved out of the Bot panel into a workbench tab: a PDF no longer opens in the narrow Bot panel (viewers are workbench tab panes), so the 340/520px pane widths cannot be forced.
test.fixme('PDF in a narrow side pane: pager, zoom and find share the header, no third row', async ({ page, env }) => {
  const hdr = { authorization: `Bearer ${env.token}` }
  const bot = await (await fetch(env.url + '/api/agents', { method: 'POST', headers: { ...hdr, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Pdf Bar' }) })).json() as { id: string }
  const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([pdf('Offsite venue brief')], { type: 'application/pdf' }), 'venue-brief.pdf')
  expect((await fetch(env.url + '/api/files/upload', { method: 'POST', headers: hdr, body: fd })).ok).toBe(true)
  await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click()
  await page.locator('.lib-rail .lib-row', { hasText: 'Pdf Bar' }).click()
  await page.locator('.lib-card-main', { hasText: 'venue-brief' }).first().click()
  await page.getByRole('dialog', { name: /Quick Look/ }).getByRole('button', { name: 'Open beside chat' }).click()
  const head = page.locator('.right-pane .viewer-head')
  await expect(head).toBeVisible()
  await expect(page.locator('.right-pane .pdf-pages canvas').first()).toBeVisible()
  for (const w of [520, 400]) {
    await page.evaluate((w) => { (document.querySelector('.right-pane') as HTMLElement).style.setProperty('width', `${w}px`, 'important') }, w)
    await page.waitForTimeout(600)
    // every control in the header or a pdf bar, grouped by row
    const rows = await page.locator('.right-pane').evaluate((pane) => {
      const ys = new Set<number>()
      for (const e of pane.querySelectorAll('.viewer-head button, .viewer-head select, .viewer-head input, .pdf-bar button, .pdf-bar select, .pdf-bar input')) { const r = e.getBoundingClientRect(); if (r.width) ys.add(Math.round((r.top + r.height / 2) / 12)) }
      return ys.size
    })
    await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-pdf-header-${w}.png` })
    expect(rows, `${w}px pane: header rows`).toBeLessThanOrEqual(w === 520 ? 1 : 2)
  }
})
