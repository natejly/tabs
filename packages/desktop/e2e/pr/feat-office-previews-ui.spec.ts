import { expect, test } from '../fixtures'
import { docx, png, pptx, xlsx } from '../../../server/src/uploads/fixtures/make-fixtures'

// Office previews: slides cards, docx page (sanitized), xlsx formula bar. Files are uploaded through the real API.
test('office files open in their own viewers', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')!
  const up = async (name: string, bytes: Buffer) => {
    const f = new FormData()
    f.set('agentId', bot.id)
    f.set('file', new File([new Uint8Array(bytes)], name))
    const r = await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: { authorization: `Bearer ${env.token}` }, body: f })
    expect(r.ok, `${name}: ${r.status}`).toBe(true)
  }
  await up('e2e-deck.pptx', pptx())
  await up('e2e-memo.docx', docx({
    'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Memo heading</w:t></w:r></w:p><w:p><w:r><w:t>Body text here.</w:t></w:r></w:p></w:body></w:document>',
  }))
  await up('e2e-book.xlsx', xlsx(3))
  // Quick Look only exists on macOS: answer the thumb route in-page (a Playwright route is opaque to the file:// renderer) so the picture path runs everywhere and no 404 reaches the console.
  await page.addInitScript((b64) => {
    const real = window.fetch.bind(window)
    window.fetch = (u, init) => String(u).includes('/api/thumb/') ? Promise.resolve(new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { headers: { 'content-type': 'image/png' } })) : real(u, init)
  }, png().toString('base64'))
  await page.reload()
  await page.locator('.rail').waitFor()

  const open = async (name: string) => {
    await page.keyboard.press('Escape') // the previous file opens full view over the rail
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    const tree = page.getByRole('navigation', { name: 'All files' })
    const row = tree.getByRole('button', { name, exact: true })
    if (!(await row.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click() // the Bot folder toggles
    await row.click()
  }

  await open('e2e-deck.pptx')
  const cards = page.locator('.slide-card')
  await expect(cards).toHaveCount(2)
  await expect(page.locator('.slide-pic')).toBeVisible()
  await expect(cards.nth(0).locator('.slide-title')).toHaveText('Welcome')
  await expect(cards.nth(1).locator('.slide-title')).toHaveText('Roadmap & plans')
  await expect(cards.nth(1).locator('table td').first()).toHaveText('Region')
  await cards.nth(1).getByText('Notes').click()
  await expect(cards.nth(1)).toContainText('Say hello first')

  await open('e2e-memo.docx')
  await expect(page.locator('.docx-page h1')).toHaveText('Memo heading')
  await expect(page.locator('.docx-page')).toContainText('Body text here.')
  expect(await page.locator('.docx-page script, .docx-page iframe, .docx-page [onclick], .docx-page img[src^="http"]').count()).toBe(0)

  await open('e2e-book.xlsx')
  await page.getByRole('tab', { name: 'Calc' }).click()
  const fx = page.locator('.sheet-cell.fx')
  await expect(fx).toHaveCount(1)
  await expect(fx).toHaveAttribute('title', '=A1+A2')
  await fx.click()
  await expect(page.locator('.sheet-addr')).toHaveText('A3')
  await expect(page.locator('.sheet-fxtext')).toHaveText('=A1+A2')
})
