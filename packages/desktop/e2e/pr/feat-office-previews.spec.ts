import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openLibraryTab } from '../library'
import { makeDocx, makePptx, makeXlsx } from '../../src/test/officeFixtures'

const OUT = process.env.OFFICE_SHOTS ?? ''
const BOT = 'Bot 02'
const soffice = (() => { try { execFileSync('soffice', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()

test.describe('office previews in place', () => {
  test.beforeAll(async ({ env }) => {
    const hdr = { authorization: `Bearer ${env.token}` }
    const bot = ((await (await fetch(env.url + '/api/agents', { headers: hdr })).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
    const up = async (name: string, data: Uint8Array) => { const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([data]), name); const r = await fetch(env.url + '/api/files/upload', { method: 'POST', headers: hdr, body: fd }); if (!r.ok) throw new Error(await r.text()) }
    await up('pv-sales.xlsx', makeXlsx())
    await up('pv-report.docx', await makeDocx())
    await up('pv-deck.pptx', await makePptx())
    if (soffice) { // a legacy .doc made by LibreOffice itself
      const d = mkdtempSync(join(tmpdir(), 'pv-'))
      writeFileSync(join(d, 'pv-old.docx'), await makeDocx({ paragraphs: ['Legacy body text.', 'Second words here.', 'Third.'] }))
      execFileSync('soffice', [`-env:UserInstallation=file://${d}/profile`, '--headless', '--convert-to', 'doc', '--outdir', d, join(d, 'pv-old.docx')], { stdio: 'ignore', timeout: 90_000 })
      await up('pv-old.doc', readFileSync(join(d, 'pv-old.doc')))
    }
  })

  test('Library cards show a first-page thumbnail; Space or click previews in place, no side split', async ({ page, theme }) => {
    const lib = await openLibraryTab(page, BOT)
    const tabsBefore = await page.locator('.top-rail .bs-tab').count()
    for (const n of ['pv-sales.xlsx', 'pv-report.docx', 'pv-deck.pptx']) {
      const card = lib.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: new RegExp(`^${n.replace('.', '\\.')}$`) }) })
      if (soffice || process.platform === 'darwin') await expect(card.locator('img.lib-img')).toBeVisible({ timeout: 30_000 })
    }
    if (OUT) await page.screenshot({ path: `${OUT}/${theme}-library-thumbs.png` })
    const open = async (n: string) => {
      await lib.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: new RegExp(`^${n.replace('.', '\\.')}$`) }) }).locator('[data-lib-key]').click()
      return page.getByRole('dialog', { name: /Quick Look/ })
    }
    let ql = await open('pv-sales.xlsx')
    await expect(ql.getByRole('gridcell', { name: 'North', exact: true })).toBeVisible()
    await expect(ql.getByRole('button', { name: 'Open to edit' })).toBeVisible()
    if (OUT) await page.screenshot({ path: `${OUT}/${theme}-quicklook-xlsx.png` })
    await page.keyboard.press('Escape')
    ql = await open('pv-report.docx')
    await expect(ql.locator('[data-office="docx"]').getByText('Quarterly report')).toBeVisible()
    await page.keyboard.press('Escape')
    ql = await open('pv-deck.pptx')
    await expect(ql.locator('[data-office="pptx"]')).toHaveAttribute('data-slide-count', '3')
    await page.keyboard.press('Escape')
    if (soffice) {
      ql = await open('pv-old.doc')
      await expect(ql.locator('.ql-office canvas').first()).toBeVisible({ timeout: 30_000 })
      if (OUT) await page.screenshot({ path: `${OUT}/${theme}-quicklook-legacy.png` })
      await page.keyboard.press('Escape')
    }
    expect(await page.locator('.top-rail .bs-tab').count()).toBe(tabsBefore) // nothing opened beside chat
  })
})
