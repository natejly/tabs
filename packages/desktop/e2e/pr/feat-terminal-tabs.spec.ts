import { mkdirSync } from 'node:fs'
import type { Locator } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'
import { stub } from '../codeSessionStub'

// The panels beside a coding session: a dock of several terminals, the review guide, PDF / CSV / ZIP in Files, a save that met a newer file, and find over a page the agent drew.

test('dock terminals split and close, Files previews documents and keeps both sides of a conflict, the review guide and find work', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'WebSocket connection' }, { type: 'allow-console-error', description: '409' }, { type: 'allow-console-error', description: '404' })
  const SHOTS = test.info().outputDir
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.addInitScript(() => { // over the session stub: more shells, a few files, a guide and one rendered page in the thread
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const shells: { id: string; title: string; kind: string; live: boolean; exitCode: null; startedAt: number }[] = []
    let n = 0, csvNow = 'name,total\nmine,1\n'
    // one blank page, offsets worked out so the reader accepts it
    const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>']
    let pdf = '%PDF-1.4\n'
    const at = objs.map((o, i) => { const here = pdf.length; pdf += `${i + 1} 0 obj${o}endobj\n`; return here })
    const xref = pdf.length
    pdf += `xref\n0 4\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
    const files = ['data.csv', 'doc.pdf', 'pack.zip', 'notes.txt']
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname, m = (init?.method ?? 'GET').toUpperCase(), S = '/api/claude-code/sessions/s1'
      if (p === `${S}/shells`) {
        if (m === 'POST') { n++; const s = { id: `sh${n}`, title: `Shell ${n}`, kind: 'shell', live: true, exitCode: null, startedAt: Date.now() }; shells.push(s); return json(s, 201) }
        return json(shells)
      }
      const sh = p.match(/\/shells\/(sh\d+)(\/term)?$/)
      if (sh && sh[2]) return json({ text: `/repo/wt ${sh[1]}\r\n$ `, next: 20, reset: false, source: 'pty' })
      if (sh && m === 'DELETE') { shells.splice(shells.findIndex((s) => s.id === sh[1]), 1); return json({ ok: true }) }
      if (p === `${S}/events`) return json([{ seq: 1, at: Date.now(), kind: 'media', caption: 'Weekly report', items: [{ id: 'a.txt', name: 'Sales.html', kind: 'text', mime: 'text/plain', size: 8, page: true, text: 'quarterly walrus numbers' }] }])
      if (p === `${S}/files`) return json({ path: '', truncated: false, entries: files.map((name) => ({ name, path: name, kind: 'file', size: 20 })) })
      if (p === `${S}/file` && m === 'PUT') {
        const body = JSON.parse(String(init?.body))
        if (body.version !== 'v2') { csvNow = 'theirs\n'; return json({ error: 'The file changed on disk since you opened it. Nothing was saved.' }, 409) }
        csvNow = body.text
        return json({ path: body.path, size: body.text.length, version: 'v3' })
      }
      if (p === `${S}/file`) {
        const path = u.searchParams.get('path')!
        if (path.endsWith('.csv')) return json({ path, size: 20, binary: false, truncated: false, text: 'name,total\n"Smith, J",42\n', version: 'v1' })
        if (path.endsWith('.txt')) return json({ path, size: 6, binary: false, truncated: false, text: csvNow === 'theirs\n' ? 'theirs\n' : 'first\n', version: csvNow === 'theirs\n' ? 'v2' : 'v1' })
        return json({ path, size: pdf.length, binary: true, truncated: false, text: '' })
      }
      if (p === `${S}/file/download`) return new Response(pdf, { headers: { 'content-type': 'application/pdf' } })
      if (p === `${S}/zip/pack.zip/inspect`) return json(u.searchParams.get('entry') ? { kind: 'archive', entry: { kind: 'text', text: 'inside the zip' } } : { kind: 'archive', entries: [{ name: 'readme.txt', size: 14, dir: false }], truncated: false })
      if (p === `${S}/review`) return json({ facts: { files: [{ path: 'src/map.ts', add: 4, del: 1, flags: [] }] }, narrative: { summary: 'Draws the survey map.', order: ['src/map.ts'], checks: ['The projection is assumed.'], model: 'x:small' } })
      return orig(input, init)
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()

  // find in thread matches the words of a page the agent drew, and outlines its card
  await tab.locator('.ct-composer textarea').click()
  await page.keyboard.press('ControlOrMeta+f')
  await page.keyboard.type('walrus')
  await expect(tab.locator('.cm-row[data-found]')).toBeVisible()
  await page.keyboard.press('Escape')

  // docked terminal: split, then close one of the two
  await page.keyboard.press('ControlOrMeta+j')
  const dock = page.getByTestId('ct-dock-term')
  await expect(dock.getByTestId('code-term')).toHaveCount(1)
  await dock.getByRole('button', { name: 'Split terminal side by side' }).click()
  await expect(dock.getByTestId('code-term')).toHaveCount(2)
  await page.screenshot({ path: `${SHOTS}/dock-split.png` })
  await dock.getByRole('button', { name: 'Close terminal' }).click()
  const sure = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Close this terminal?' }) // asked when the setting is on
  await sure.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect(dock.getByTestId('code-term')).toHaveCount(1)
  await page.getByTestId('ct-dock-toggle').click()

  const openPanel = async (name: string) => {
    await page.getByLabel('Message to the session').first().click()
    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Alt+Backslash`) // the empty panel lists every surface (the header "+" is gone)
    await page.getByTestId('ct-launcher').getByRole('button', { name }).click()
  }
  await openPanel('Review guide')
  const guide = page.getByTestId('review-guide')
  await expect(guide).toContainText('Draws the survey map.')
  await expect(guide).toContainText('src/map.ts')
  await page.screenshot({ path: `${SHOTS}/guide.png` })

  await openPanel('Files')
  const row = (name: string): Locator => page.getByTestId('code-files').locator(`.fv-row[data-path="${name}"]`)
  const back = async () => { if (!(await row('data.csv').isVisible())) await page.getByTestId('code-files').getByRole('button', { name: /back|files/i }).first().click() }
  await row('data.csv').click()
  await expect(page.getByTestId('files-table').filter({ visible: true }).first().locator('td').first()).toHaveText('Smith, J')
  await page.screenshot({ path: `${SHOTS}/csv.png` })
  await back()
  await row('doc.pdf').click()
  await expect(page.getByTestId('files-pdf').filter({ visible: true }).first().locator('canvas').first()).toBeVisible()
  await back()
  await row('pack.zip').click()
  await page.getByTestId('files-zip').filter({ visible: true }).first().getByRole('button', { name: 'readme.txt' }).click()
  await expect(page.getByTestId('files-zip').filter({ visible: true }).first()).toContainText('inside the zip')
  await back()

  // a save that meets a newer file keeps both texts and asks
  await row('notes.txt').click()
  await page.getByTestId('files-edit').filter({ visible: true }).first().click()
  await page.getByTestId('files-editor').filter({ visible: true }).first().fill('mine\n')
  const conflict = page.getByTestId('files-conflict').filter({ visible: true }).first()
  if (!(await conflict.isVisible())) await page.getByTestId('files-save').filter({ visible: true }).first().click().catch(() => {}) // autosave may have asked already
  await expect(conflict).toContainText('theirs')
  await expect(conflict).toContainText('mine')
  await expect(page.getByTestId('files-keep-mine').filter({ visible: true }).first()).toBeEnabled()
  await page.screenshot({ path: `${SHOTS}/conflict.png`, animations: 'disabled' })
  await page.getByTestId('files-keep-mine').filter({ visible: true }).first().click()
  await expect(conflict).toHaveCount(0)
  await expect(page.getByTestId('files-preview').filter({ visible: true }).first()).toContainText('mine')
})
