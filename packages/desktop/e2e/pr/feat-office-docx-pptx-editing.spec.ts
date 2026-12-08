import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { DocxDoc } from '../../src/renderer/src/plugins/office/docxEdit'
import { PptxDoc } from '../../src/renderer/src/plugins/office/pptxEdit'
import JSZip from 'jszip'
import { makeDocx, makePptx } from '../../src/test/officeFixtures'

const OUT = process.env.OFFICE_SHOTS ?? ''
const BOT = 'Bot 02'

test.describe('docx and pptx editing', () => {
  let ids: Record<string, string> = {}
  let env_: { url: string; token: string }
  const api = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(env_.url + path, { ...init, headers: { authorization: `Bearer ${env_.token}`, ...(init.headers ?? {}) } })
    if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${r.status} ${await r.text()}`)
    return r
  }
  test.beforeAll(async ({ env }) => {
    env_ = env
    const bot = ((await (await api('/api/agents')).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
    const up = async (name: string, data: Uint8Array) => {
      const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([data]), name)
      return (await (await api('/api/files/upload', { method: 'POST', body: fd })).json()) as { id: string }
    }
    ids = { docx: (await up('memo.docx', await makeDocx())).id, pptx: (await up('talk.pptx', await makePptx())).id }
  })
  const shot = async (page: import('@playwright/test').Page, theme: string, n: string) => { if (!OUT) return; await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${theme}-${n}.png` }) }
  const blob = async (id: string) => new Uint8Array(await (await (await api(`/api/files/${id}/blob`)).blob()).arrayBuffer())
  const pane = (page: import('@playwright/test').Page) => page.getByRole('group', { name: new RegExp(`^${BOT} (file|tile)$`) }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last()

  test('docx: edit a paragraph and save; the bold run elsewhere stays bold; a new version exists', async ({ page, theme }) => {
    const p = await openLibraryFileFull(page, BOT, 'memo.docx')
    await p.getByRole('button', { name: 'Edit text' }).click()
    await expect(p.getByText(/Every save is a new version/)).toBeVisible()
    await p.getByRole('textbox', { name: 'Paragraph 2', exact: true }).fill('Offsite plan for November.')
    await p.getByRole('textbox', { name: 'Paragraph 2', exact: true }).press('Enter')
    await expect(p.getByRole('status').filter({ hasText: 'Unsaved changes' })).toBeVisible()
    await expect(p.locator('[data-office="docx"] .office-docx-scroll').getByText('Offsite plan for November.')).toBeVisible() // the page re-renders from the patched package
    const bold = p.getByRole('textbox', { name: 'Paragraph 3', exact: true })
    await bold.focus()
    await p.getByRole('button', { name: 'Italic' }).first().click()
    await shot(page, theme, 'docx-editing')
    await p.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(p.getByRole('status').filter({ hasText: 'Saved as a new version' })).toBeVisible()
    const versions = (await (await api(`/api/files/${ids.docx}/versions`)).json()) as unknown[]
    expect(versions.length).toBeGreaterThanOrEqual(2)
    const bytes = await blob(ids.docx!)
    const ps = (await DocxDoc.open(bytes)).paragraphs()
    expect(ps[1]!.text).toBe('Offsite plan for November.')
    expect(ps[2]!.bold).toBe(false) // only its first run was bold: not every run
    expect(ps[2]!.italic).toBe(true)
    expect(ps.find((x) => x.text === 'Lakehouse')).toBeTruthy() // the table is intact
    const z = await JSZip.loadAsync(bytes)
    expect(await z.file('word/document.xml')!.async('string')).toMatch(/<w:rPr><w:b\/><w:i\/><\/w:rPr><w:t xml:space="preserve">Boldwords /) // the bold run is still bold
    expect(await z.file('word/styles.xml')!.async('string')).toContain('Heading1')
  })

  test('pptx: edit text and duplicate a slide, save, and it persists', async ({ page, theme }) => {
    const p = await openLibraryFileFull(page, BOT, 'talk.pptx')
    await p.getByRole('button', { name: 'Edit slides' }).click()
    await expect(p.getByText(/view-only here/)).toBeVisible()
    const body = p.getByRole('textbox', { name: 'Body', exact: true })
    await body.fill('Welcome to the November offsite')
    await body.blur()
    await expect(p.getByRole('status').filter({ hasText: 'Unsaved changes' })).toBeVisible()
    await p.getByRole('button', { name: 'Duplicate slide' }).click()
    await expect(p.locator('[data-office="pptx"]')).toHaveAttribute('data-slide-count', '4')
    await shot(page, theme, 'pptx-editing')
    await p.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(p.getByRole('status').filter({ hasText: 'Saved as a new version' })).toBeVisible()
    const slides = await (await PptxDoc.open(await blob(ids.pptx!))).slides()
    expect(slides.length).toBe(4)
    expect(slides[0]!.shapes[1]!.text).toBe('Welcome to the November offsite')
    expect(slides[1]!.shapes[1]!.text).toBe('Welcome to the November offsite') // the copy
    expect(slides[2]!.shapes[0]!.text).toBe('Agenda')
    expect(((await (await api(`/api/files/${ids.pptx}/versions`)).json()) as unknown[]).length).toBeGreaterThanOrEqual(2)
  })
})
