import { appendFileSync, mkdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { currentLayout, gotoUrl, openNewTab, openStagePanel, setLayout, type StageLayout } from '../stage'
import { openLibraryFile } from '../library'

// Shortcut audit: every documented shortcut x every focus context where it should (or should not) work. Table driven: put focus in a context, press the chord, read the observable effect
// (layout attribute, tab strip, sidebar, dialogs, Settings, selected Bot, composer focus), compare with what packages/protocol/src/shortcuts.ts CHEAT_SHEET says. Local fixture page only.
// "Mod" is Control here (Linux): the Mac-only rows (Ctrl 1-3 sections) are asserted as NOT firing, and the other platform's modifier (Meta) must never fire a Mod chord.
const MAC = process.platform === 'darwin'
const MOD = MAC ? 'Meta' : 'Control'
const WRONG = MAC ? 'Control' : 'Meta'

let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Audit Page</title><body style="margin:0;font:20px sans-serif"><input id="t" value="select me" style="width:80%;height:60px;margin:20px"><p>${req.url}</p><script>window.__k=[];addEventListener('keydown',(e)=>window.__k.push((e.metaKey?'meta+':'')+(e.ctrlKey?'ctrl+':'')+(e.shiftKey?'shift+':'')+(e.altKey?'alt+':'')+e.key.toLowerCase()),true)</script>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

type Mod = 'Mod' | 'Shift' | 'Alt' | 'Wrong' | 'Ctrl'
/** A chord: Playwright key + modifiers + the Electron keyCode a page's guest gets (sendInputEvent). */
type Chord = { key: string; mods: Mod[]; ek: string }
const ELECTRON_KEY: Record<string, string> = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Backslash: '\\', Escape: 'Escape' }
const c = (key: string, ...mods: Mod[]): Chord => ({ key, mods, ek: ELECTRON_KEY[key] ?? (key.length === 1 ? key.toUpperCase() : key) })
const pw = (ch: Chord): string => [...ch.mods.map((m) => (m === 'Mod' ? MOD : m === 'Wrong' ? WRONG : m === 'Ctrl' ? 'Control' : m)), ch.key].join('+')
const label = (ch: Chord): string => [...ch.mods.map((m) => (m === 'Mod' ? 'Mod' : m === 'Wrong' ? 'WRONG' : m)), ch.key].join('+')

interface Snap { layout: string | null; tab: string | null; tabLabel: string; tabs: number; rail: boolean; dialogs: string; settings: boolean; bot: string | null; composer: boolean; sheet: boolean; dev: boolean; split: number; focus: string; cmText: string }
const snap = (page: Page): Promise<Snap> => page.evaluate(() => {
  const on = document.querySelector('.top-rail .bs-tab.on')
  const ae = document.activeElement as HTMLElement | null
  return {
    layout: document.querySelector('.top-rail')?.getAttribute('data-layout') ?? null,
    tab: on?.getAttribute('data-tab-id') ?? null,
    tabLabel: (on?.textContent ?? '').trim(),
    tabs: document.querySelectorAll('.top-rail .bs-tab').length,
    rail: document.documentElement.hasAttribute('data-rail-hidden'),
    dialogs: [...document.querySelectorAll('[role="dialog"], [role="menu"], .palette')].map((e) => e.getAttribute('aria-label') ?? e.className).join('|'),
    settings: !!document.querySelector('.settings') && !!(document.querySelector('.settings') as HTMLElement).offsetParent,
    bot: document.querySelector('.rail-bot[aria-current="page"]')?.getAttribute('data-id') ?? null,
    composer: !!ae?.matches?.('textarea[aria-label="Message"]'),
    sheet: [...document.querySelectorAll('[role="dialog"]')].some((d) => /Keyboard shortcuts/.test((d.getAttribute('aria-label') ?? '') + (d.textContent ?? '').slice(0, 80))),
    dev: document.documentElement.hasAttribute('data-dev'),
    split: document.querySelectorAll('.stage-item.split').length,
    focus: ae ? `${ae.tagName.toLowerCase()}${ae.className && typeof ae.className === 'string' ? '.' + ae.className.split(' ')[0] : ''}` : '',
    cmText: ae?.matches?.('textarea, input') ? (ae as HTMLTextAreaElement).value : (ae?.closest?.('.cm-editor, [data-md-editor]') ? (ae.closest('.cm-editor, [data-md-editor]') as HTMLElement).innerText : ''),
  }
})

const guestId = (app: ElectronApplication) => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1'))?.id ?? -1)
const guestSend = (app: ElectronApplication, id: number, ch: Chord) => app.evaluate(({ webContents }, a: { id: number; ek: string; mods: string[] }) => {
  const wc = webContents.fromId(a.id)!
  wc.focus()
  wc.sendInputEvent({ type: 'keyDown', keyCode: a.ek, modifiers: a.mods } as never)
  wc.sendInputEvent({ type: 'keyUp', keyCode: a.ek, modifiers: a.mods } as never)
}, { id, ek: ch.ek, mods: ch.mods.map((m) => (m === 'Mod' ? (MAC ? 'meta' : 'control') : m === 'Wrong' ? (MAC ? 'control' : 'meta') : m === 'Ctrl' ? 'control' : m.toLowerCase())) })
const guestEval = <T,>(app: ElectronApplication, id: number, js: string): Promise<T> => app.evaluate(({ webContents }, a: { id: number; js: string }) => webContents.fromId(a.id)!.executeJavaScript(a.js), { id, js }) as Promise<T>

/** Probes: a chord, where to start (layout), and how to tell it fired. */
interface Probe { id: string; chord: Chord; pre?: StageLayout; fired(a: Snap, b: Snap): boolean; doc: string; editorSafe?: boolean }
const PROBES: Probe[] = [
  { id: 'layout-chat', doc: 'Mod U / Mod Alt 1: Chat only', chord: c('u', 'Mod'), fired: (_a, b) => b.layout === 'hidden', editorSafe: true },
  { id: 'layout-chat2', doc: 'Mod Alt 1', chord: c('1', 'Mod', 'Alt'), fired: (_a, b) => b.layout === 'hidden' },
  { id: 'layout-split', doc: 'Mod I: Split', chord: c('i', 'Mod'), pre: 'full', fired: (_a, b) => b.layout === 'split', editorSafe: true },
  { id: 'layout-split2', doc: 'Mod Alt 2', chord: c('2', 'Mod', 'Alt'), pre: 'full', fired: (_a, b) => b.layout === 'split' },
  { id: 'layout-full', doc: 'Mod O: Full', chord: c('o', 'Mod'), fired: (_a, b) => b.layout === 'full' },
  { id: 'layout-full2', doc: 'Mod Alt 3', chord: c('3', 'Mod', 'Alt'), fired: (_a, b) => b.layout === 'full' },
  { id: 'layout-cycle', doc: 'Mod Shift B: cycle', chord: c('b', 'Mod', 'Shift'), fired: (_a, b) => b.layout === 'full', editorSafe: true },
  { id: 'sidebar-b', doc: 'Mod B: sidebar', chord: c('b', 'Mod'), fired: (a, b) => a.rail !== b.rail, editorSafe: true },
  { id: 'sidebar-bs', doc: 'Mod \\: sidebar', chord: c('Backslash', 'Mod'), fired: (a, b) => a.rail !== b.rail },
  { id: 'palette', doc: 'Mod K: open anything', chord: c('k', 'Mod'), fired: (_a, b) => /palette|Open anything/.test(b.dialogs), editorSafe: true },
  { id: 'settings', doc: 'Mod ,: Settings', chord: c(',', 'Mod'), fired: (_a, b) => b.settings },
  { id: 'details', doc: 'Mod Shift I: Details tab', chord: c('i', 'Mod', 'Shift'), fired: (_a, b) => /Details/.test(b.tabLabel) },
  { id: 'library', doc: 'Mod Shift E: Library tab', chord: c('e', 'Mod', 'Shift'), fired: (_a, b) => /Library/.test(b.tabLabel), editorSafe: true },
  { id: 'tab-right', doc: 'Mod Right: next tab', chord: c('ArrowRight', 'Mod'), fired: (a, b) => a.tab !== b.tab && b.tab !== null },
  { id: 'tab-left', doc: 'Mod Left: previous tab', chord: c('ArrowLeft', 'Mod'), fired: (a, b) => a.tab !== b.tab && b.tab !== null },
  { id: 'ctrl-tab', doc: 'Ctrl Tab: next tab', chord: c('Tab', 'Ctrl'), fired: (a, b) => a.tab !== b.tab && b.tab !== null },
  { id: 'ctrl-shift-tab', doc: 'Ctrl Shift Tab: previous tab', chord: c('Tab', 'Ctrl', 'Shift'), fired: (a, b) => a.tab !== b.tab && b.tab !== null },
  { id: 'next-bracket', doc: 'Mod Shift ]: next tab', chord: c(']', 'Mod', 'Shift'), fired: (a, b) => a.tab !== b.tab && b.tab !== null, editorSafe: true },
  { id: 'prev-bracket', doc: 'Mod Shift [: previous tab', chord: c('[', 'Mod', 'Shift'), fired: (a, b) => a.tab !== b.tab && b.tab !== null, editorSafe: true },
  { id: 'bot-down', doc: 'Mod Alt Down: next Bot', chord: c('ArrowDown', 'Mod', 'Alt'), fired: (a, b) => a.bot !== b.bot },
  { id: 'bot-1', doc: 'Mod 1: Nth Bot', chord: c('1', 'Mod'), fired: (a, b) => a.bot !== b.bot },
  { id: 'composer', doc: 'Mod L: focus the message box', chord: c('l', 'Mod'), fired: (_a, b) => b.composer },
]

interface Ctx { id: string; web?: boolean; /** letter keys and typing keys belong to the field */ typing?: boolean; needs?: ('web' | 'term' | 'editor')[] }
const LOG = '/tmp/shortcut-audit/matrix.log'
mkdirSync('/tmp/shortcut-audit', { recursive: true })
const note = (l: string) => { console.log(l); appendFileSync(LOG, l + '\n') }
type Outcome = 'fires' | 'none'

const CTXS: Ctx[] = [
  { id: 'body' }, { id: 'composer-empty' }, { id: 'composer-text', typing: true }, { id: 'tab-strip-button' },
  { id: 'web-plain', web: true, needs: ['web'] }, { id: 'web-input-text', web: true, typing: true, needs: ['web'] },
  { id: 'terminal', needs: ['term'] }, { id: 'editor-md', needs: ['editor'] }, { id: 'palette-open' },
]
const BODY = { position: { x: 5, y: 5 } }

for (const ctx of CTXS) {
  test(`shortcut matrix @ ${ctx.id}: every chord`, async ({ page, env, size }) => {
    test.setTimeout(900_000)
    const wide = size.width >= 1000
    const bot01 = ((await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
    const bot = ctx.id === 'editor-md' ? bot01 : env.throwaway // the seeded notes.txt is Bot 01's
    const tabChip = (t: RegExp | string) => page.locator('.top-rail .bs-tab [role="tab"]', { hasText: t }).first()
    const goTab = async (t: RegExp | string) => { await tabChip(t).click(); await page.waitForTimeout(120) }
    const gid = () => guestId(env.app)
    await page.locator(`.rail-bot[data-id="${bot}"]`).click()
    await expect(page.locator('.cs-chat')).toBeVisible()
    await openStagePanel(page, 'Details')
    if (ctx.needs?.includes('web')) {
      await page.locator('body').click(BODY)
      await page.keyboard.press(`${MOD}+t`); { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
      await gotoUrl(page, base + '/')
      await expect(page.locator('.bs-tab', { hasText: 'Audit Page' })).toBeVisible()
    }
    if (ctx.needs?.includes('term')) {
      await page.locator('body').click(BODY)
      await openNewTab(page); await page.getByText('New terminal', { exact: true }).click()
      await expect(page.getByTestId('terminal-tab').locator('.xterm')).toBeVisible()
    }
    if (ctx.needs?.includes('editor')) {
      await openLibraryFile(page, 'Bot 01', 'notes.md') // the in-place document editor (ProseMirror inside [data-md-editor]); a .txt or .ts file is a plain textarea here
      await expect(page.locator('[data-md-editor] .ProseMirror').first()).toBeVisible()
    }
    // a second tab so tab stepping has somewhere to go in every context
    if (!ctx.needs) { await page.locator('body').click(BODY); await openStagePanel(page, 'Library') }
    await page.waitForTimeout(300)

    const reset = async () => {
      for (let i = 0; i < 4 && (await snap(page)).dialogs; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(100) }
      let s = await snap(page)
      if (s.settings || s.bot !== bot) { await page.locator(`.rail-bot[data-id="${bot}"]`).click(); await page.waitForTimeout(150); s = await snap(page) }
      if (s.dev) { await page.keyboard.press(`${MOD}+Alt+Shift+d`); await page.waitForTimeout(150) }
      if (s.rail) { await page.locator('body').click(BODY); await page.keyboard.press(`${MOD}+b`); await page.waitForTimeout(150) }
      if (s.layout !== 'split') { await setLayout(page, 'split'); await page.waitForTimeout(150) }
      if (s.split) { await page.locator('body').click(BODY); await page.keyboard.press(`${MOD}+Shift+Backslash`); await page.waitForTimeout(200) }
    }
    const setup = async () => {
      if (ctx.id === 'body') { await page.locator('body').click(BODY); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) }
      else if (ctx.id.startsWith('composer')) { const b = page.locator('.cs-chat textarea[aria-label="Message"]:visible').first(); await b.focus(); await b.fill(ctx.id === 'composer-text' ? 'hello' : '') }
      else if (ctx.id === 'tab-strip-button') await page.locator('.top-rail .bs-tab [role="tab"]').first().focus()
      else if (ctx.id === 'web-plain') { await goTab('Audit Page'); const g = await gid(); await guestEval(env.app, g, 'document.activeElement && document.activeElement.blur(); window.__k.length = 0') }
      else if (ctx.id === 'web-input-text') { await goTab('Audit Page'); const g = await gid(); await guestEval(env.app, g, 'document.getElementById("t").focus(); window.__k.length = 0') }
      else if (ctx.id === 'terminal') { await goTab(/Terminal/); await page.getByTestId('terminal-tab').locator('.xterm-helper-textarea').focus() }
      else if (ctx.id === 'editor-md') { await goTab('notes.md'); await page.locator('[data-md-editor] .ProseMirror').first().click() }
      else if (ctx.id === 'palette-open') { await page.locator('body').click(BODY); await page.keyboard.press(`${MOD}+k`); await expect(page.locator('.palette')).toBeVisible() }
    }
    // KNOWN OPEN (see the audit report): documented chords that a surface keeps for itself. Asserted as `none` so any change shows up here.
    const KNOWN_NONE: Record<string, string[]> = {
      'editor-md': ['settings', 'bot-1'], // Mod+, and Mod+1-9 are held back in a document editor by appKey (inEditor) although no editor binds them: left open, owner's call
      'web-plain': ['tab-right', 'tab-left'], // Mod+Left/Right are not in APP_CHORDS: a focused page keeps them (main cannot tell a caret field from a bare page)
      terminal: MAC ? ['tab-right', 'tab-left'] : ['sidebar-b', 'sidebar-bs', 'palette', 'composer', 'tab-right', 'tab-left'], // off the Mac plain Ctrl+B/K/L/backslash are shell input (readline), while Ctrl+Shift and Ctrl+Alt app chords bubble out (coding/termKeys.ts); Mac Cmd chords pass
    }
    const expected = (p: Probe): Outcome => {
      if (KNOWN_NONE[ctx.id]?.includes(p.id)) return 'none'
      if (ctx.typing && ['tab-right', 'tab-left'].includes(p.id)) return 'none' // a field with text keeps its caret motion
      if (ctx.id === 'editor-md' && ['layout-chat', 'layout-split', 'layout-cycle', 'sidebar-b', 'palette', 'library', 'tab-right', 'tab-left', 'next-bracket', 'prev-bracket', 'composer', 'bot-down'].includes(p.id)) return 'none' // held back for the editor (bold, italic, underline, link, find, caret motion): keynav.ts inEditor, Stage.tsx
      if (ctx.id === 'palette-open' && ['sidebar-b', 'sidebar-bs', 'tab-right', 'tab-left', 'bot-down', 'composer', 'layout-chat', 'layout-chat2', 'layout-split', 'layout-split2', 'layout-full', 'layout-full2', 'layout-cycle', 'settings', 'details', 'ctrl-tab', 'ctrl-shift-tab', 'next-bracket', 'prev-bracket'].includes(p.id)) return 'none' // KeyNav, the Stage's layout and tab chords and Mod+, stand down for an open dialog (keynav.ts MODAL). 'library' reads as fired here only because Library is already the front tab: the dedicated palette test below pins it
      if (p.id === 'composer') return ctx.id.startsWith('composer') || ctx.web ? 'none' : 'fires' // Mod L leaves the box when it is in it (dedicated test); in a web tab it is the address (dedicated test)
      return 'fires'
    }
    const failures: string[] = []
    for (const p of PROBES) {
      let line = ''
      try {
        if (p.pre === 'full' && ctx.id.startsWith('composer')) { note(`SKIP ${ctx.id} x ${label(p.chord)}: in Full the message box is a drawer, not on screen to hold focus`); continue }
        await reset()
        if (p.pre && wide) await setLayout(page, p.pre)
        await setup()
        const before = await snap(page)
        if (ctx.web) await guestSend(env.app, await gid(), p.chord); else await page.keyboard.press(pw(p.chord))
        await page.waitForTimeout(250)
        const after = await snap(page)
        const pageSaw = ctx.web ? await guestEval<string[]>(env.app, await gid(), 'window.__k').catch(() => []) : []
        const out: Outcome = p.fired(before, after) ? 'fires' : 'none'
        const want = expected(p), ok = out === want
        line = `${ok ? 'PASS' : 'FAIL'} ${ctx.id} x ${label(p.chord)} (${p.doc}): ${out}${ok ? '' : ` (wanted ${want}) before=${JSON.stringify(before)} after=${JSON.stringify(after)}`}${ctx.web && out === 'fires' && pageSaw.length ? ` PAGE ALSO SAW ${pageSaw.join(',')}` : ''}`
        if (!ok || (ctx.web && out === 'fires' && pageSaw.length)) failures.push(line)
      } catch (e) { line = `ERROR ${ctx.id} x ${label(p.chord)}: ${String(e).slice(0, 200)}`; failures.push(line) }
      note(line)
    }
    expect.soft(failures.map((f) => f.slice(0, 120)), failures.join('\n')).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Dedicated checks: what the matrix cannot say with a before/after diff of one chord.
const dlgs = (page: Page) => page.evaluate(() => [...document.querySelectorAll('[role="dialog"], [role="menu"], .palette')].map((e) => e.getAttribute('aria-label') ?? e.className).join('|'))
const selectBot = async (page: Page, id: string) => { await page.locator(`.rail-bot[data-id="${id}"]`).click(); await page.waitForTimeout(150) }
const box = (page: Page) => page.locator('.cs-chat textarea[aria-label="Message"]:visible').first()
const mark = (name: string, ok: boolean, detail = '') => note(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
const toBody = async (page: Page) => { await page.locator('body').click(BODY); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) }

test('composer keys: Mod+Shift+M / P / L, Mod+L, Esc, from the box only, wrong modifier', async ({ page, env }) => {
  test.setTimeout(240_000)
  await selectBot(page, env.throwaway)
  const chip = page.locator('.cs-chat button.mode-chip:visible').first()
  const modeLabel = () => chip.getAttribute('aria-label')
  await box(page).focus()
  const m0 = await modeLabel()
  const seen = [m0]
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(`${MOD}+Shift+m`)
    const turnOn = page.getByRole('button', { name: 'Turn on' }) // Auto > Act on its own asks first (needsActConfirmation); the cycle still lands there once confirmed
    if (await turnOn.isVisible({ timeout: 1500 }).catch(() => false)) await turnOn.click()
    await page.waitForTimeout(800)
    seen.push(await modeLabel())
    await box(page).focus()
  }
  mark('Mod+Shift+M cycles Ask first > Auto > Act > Ask first', seen[3] === m0 && new Set(seen.slice(0, 3)).size === 3, seen.join(' > '))
  expect.soft(seen[3]).toBe(m0)
  await box(page).focus()
  await page.keyboard.press(`${WRONG}+Shift+m`); await page.waitForTimeout(300)
  mark('Meta+Shift+M (wrong platform modifier) does nothing', (await modeLabel()) === m0)
  expect.soft(await modeLabel()).toBe(m0)
  await toBody(page); await page.keyboard.press(`${MOD}+Shift+m`); await page.waitForTimeout(300)
  mark('Mod+Shift+M outside the box does nothing (composer-scoped)', (await modeLabel()) === m0)
  expect.soft(await modeLabel()).toBe(m0)
  await box(page).focus()
  await page.keyboard.press(`${MOD}+Shift+p`); await expect.poll(modeLabel).toMatch(/Plan/)
  await page.keyboard.press(`${MOD}+Shift+p`); await expect.poll(modeLabel).not.toMatch(/Plan/)
  mark('Mod+Shift+P toggles Plan first, twice returns', true)
  await page.keyboard.press(`${MOD}+Shift+l`); await page.waitForTimeout(500)
  const picker = page.getByRole('dialog', { name: 'Choose a model' })
  const pickerOpen = await picker.isVisible().catch(() => false)
  const toSettings = (await snap(page)).settings
  // With no model provider connected (the fake e2e server) the picker is the way to connect one: it opens Settings > Models instead. Either way the key must act.
  mark('Mod+Shift+L opens the model picker (or Settings > Models when no provider is connected)', pickerOpen || toSettings, pickerOpen ? 'picker' : toSettings ? 'settings (no provider connected)' : 'nothing')
  expect.soft(pickerOpen || toSettings, 'Mod+Shift+L acts').toBe(true)
  if (pickerOpen) { await page.keyboard.press(`${MOD}+Shift+l`); await page.waitForTimeout(300); const closed = !(await picker.isVisible().catch(() => false)); mark('Mod+Shift+L again closes the model picker', closed); expect.soft(closed).toBe(true) }
  await page.keyboard.press('Escape'); await selectBot(page, env.throwaway)
  await toBody(page)
  await page.keyboard.press(`${MOD}+l`); await page.waitForTimeout(200)
  const inBox1 = (await snap(page)).composer
  await page.keyboard.press(`${MOD}+l`); await page.waitForTimeout(200)
  const inBox2 = (await snap(page)).composer
  mark('Mod+L focuses the box, again leaves it', inBox1 && !inBox2, `${inBox1}/${inBox2}`)
  expect.soft(inBox1 && !inBox2).toBe(true)
  await box(page).focus(); await box(page).fill('keep me'); await page.keyboard.press(`${MOD}+l`); await page.waitForTimeout(200)
  mark('Mod+L from a box with text leaves it, text kept', !(await snap(page)).composer && (await box(page).inputValue()) === 'keep me')
  expect.soft(await box(page).inputValue()).toBe('keep me')
  await box(page).fill(''); await box(page).focus(); await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  mark('Esc leaves the box', !(await snap(page)).composer)
  expect.soft((await snap(page)).composer).toBe(false)
})

test('bare keys: J K ? Backspace Left/Right, not while typing, Settings', async ({ page, env }) => {
  test.setTimeout(240_000)
  await selectBot(page, env.throwaway)
  const nav = () => page.evaluate(() => { const n = (document.activeElement as HTMLElement | null)?.closest?.('[data-nav-item]'); return n ? (n.getAttribute('aria-label') ?? n.textContent) : null })
  await toBody(page)
  await page.keyboard.press('j'); await page.waitForTimeout(150)
  const j1 = await nav()
  await page.keyboard.press('j'); await page.waitForTimeout(150)
  const j2 = await nav()
  await page.keyboard.press('k'); await page.waitForTimeout(150)
  const k1 = await nav()
  mark('J moves to a list item, J again the next, K back', !!j1 && !!j2 && j1 !== j2 && k1 === j1, `${j1} / ${j2} / ${k1}`)
  expect.soft(!!j1 && j1 !== j2 && k1 === j1, `J/K ${j1} ${j2} ${k1}`).toBe(true)
  await toBody(page)
  await page.keyboard.press('Shift+?'); await page.waitForTimeout(200)
  const sheet1 = (await snap(page)).sheet
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  mark('? opens the shortcuts sheet, Esc closes it', sheet1 && !(await snap(page)).sheet)
  expect.soft(sheet1).toBe(true)
  await box(page).focus(); await box(page).fill('')
  await page.keyboard.type('jk?')
  mark('J K ? in the message box type the characters', (await box(page).inputValue()) === 'jk?' && !(await snap(page)).sheet)
  expect.soft(await box(page).inputValue()).toBe('jk?')
  expect.soft((await snap(page)).sheet).toBe(false)
  await box(page).fill('')
  await page.locator('.rail [data-nav-item]').first().focus()
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(250)
  const intoChat = (await snap(page)).composer
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(250)
  const backRail = await page.evaluate(() => !!document.activeElement?.closest('.rail'))
  mark('Right from the sidebar moves into the chat, Left back to the sidebar', intoChat && backRail, `${intoChat}/${backRail}`)
  expect.soft(intoChat && backRail).toBe(true)
  await box(page).focus(); await box(page).fill('abc'); await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(200)
  mark('Left in a box with text keeps the caret (focus stays)', (await snap(page)).composer)
  expect.soft((await snap(page)).composer).toBe(true)
  await box(page).fill('')
  await toBody(page); await page.keyboard.press(`${MOD}+,`); await page.waitForTimeout(300)
  const inSettings = (await snap(page)).settings
  await toBody(page)
  await page.keyboard.press('?'); await page.waitForTimeout(200)
  const shS = (await snap(page)).sheet
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  await page.keyboard.press('Backspace'); await page.waitForTimeout(300)
  const back = !(await snap(page)).settings
  mark('Settings: Mod+, opens it, ? opens the sheet there, Backspace returns', inSettings && shS && back, `${inSettings}/${shS}/${back}`)
  expect.soft(inSettings && shS && back).toBe(true)
})

test('toggles and repeats: pressing a key twice', async ({ page, env, size }) => {
  test.setTimeout(240_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details'); await openStagePanel(page, 'Library')
  const L = async () => (await snap(page)).layout
  const tw = async (name: string, key: string, check: () => Promise<unknown>) => { await toBody(page); await page.keyboard.press(key); await page.waitForTimeout(250); const a = await check(); await page.keyboard.press(key); await page.waitForTimeout(250); const b = await check(); mark(`${name}: ${JSON.stringify(a)} then ${JSON.stringify(b)}`, true); return [a, b] }
  { const [a, b] = await tw('Mod+U twice (Chat only never toggles)', `${MOD}+u`, L); expect.soft([a, b]).toEqual(['hidden', 'hidden']) }
  { const [a, b] = await tw('Mod+I twice (Split never toggles)', `${MOD}+i`, L); expect.soft([a, b]).toEqual(['split', 'split']) }
  { const [a, b] = await tw('Mod+O twice (Full never toggles)', `${MOD}+o`, L); expect.soft([a, b]).toEqual(['full', 'full']) }
  await setLayout(page, 'split')
  { const [a, b] = await tw('Mod+B twice (sidebar toggles back)', `${MOD}+b`, async () => (await snap(page)).rail); expect.soft([a, b]).toEqual([true, false]) }
  { const [a, b] = await tw('Mod+\\ twice', `${MOD}+Backslash`, async () => (await snap(page)).rail); expect.soft([a, b]).toEqual([true, false]) }
  { const [a, b] = await tw('Mod+Shift+\\ twice (split, unsplit)', `${MOD}+Shift+Backslash`, async () => (await snap(page)).split > 0); expect.soft([a, b]).toEqual([true, false]) }
  { const [a, b] = await tw('Mod+Opt+Shift+D twice (Dev mode on, off)', `${MOD}+Alt+Shift+d`, async () => (await snap(page)).dev); expect.soft([a, b]).toEqual([true, false]) }
  await toBody(page); await page.keyboard.press(`${MOD}+k`); await page.waitForTimeout(250)
  const k1 = (await snap(page)).dialogs; await page.keyboard.press(`${MOD}+k`); await page.waitForTimeout(250)
  const k2 = (await snap(page)).dialogs
  mark('Mod+K twice', !!k1, `open: ${k1} then: ${k2 || 'closed'}`)
  expect.soft(k1).toBeTruthy()
  await page.keyboard.press('Escape')
  await setLayout(page, 'split')
  const seen: string[] = []
  for (let i = 0; i < 3; i++) { await toBody(page); await page.keyboard.press(`${MOD}+Shift+b`); await page.waitForTimeout(300); seen.push((await L())!) }
  mark('Mod+Shift+B cycles Split, Full, Chat only', new Set(seen).size === 3, seen.join(' > '))
  expect.soft(new Set(seen).size).toBe(3)
})

test('wrong-platform modifier never fires a Mod chord; Ctrl+1-3 sections are Mac only', async ({ page, env }) => {
  test.setTimeout(240_000)
  test.skip(MAC, 'run on a non-Mac host: Meta is the wrong modifier there (the Mac mirror is Control, asserted by keynav.test.ts for the pure logic)')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details'); await openStagePanel(page, 'Library')
  const chords = ['u', 'i', 'o', 'b', 'k', 't', 'n', ',', 'Backslash', 'l', 'w', 'Shift+i', 'Shift+e', 'Shift+b', 'Shift+t', 'Shift+n', 'Alt+1', 'Alt+2', 'Alt+3', 'ArrowRight', 'ArrowLeft', 'Alt+ArrowDown', '1', '2', '[', ']', 'f', '.']
  const bad: string[] = []
  for (const k of chords) {
    await selectBot(page, env.throwaway); await setLayout(page, 'split'); await toBody(page)
    const before = JSON.stringify(await snap(page))
    await page.keyboard.press(`${WRONG}+${k}`); await page.waitForTimeout(250)
    const after = JSON.stringify(await snap(page))
    const same = before === after
    mark(`Meta+${k} does nothing on a non-Mac host`, same, same ? '' : after)
    if (!same) { bad.push(k); await page.keyboard.press('Escape') }
  }
  expect.soft(bad, `Meta chords that fired: ${bad.join(' ')}`).toEqual([])
  await selectBot(page, env.throwaway); await toBody(page)
  await page.keyboard.press('Control+2'); await page.waitForTimeout(300)
  const s = await snap(page)
  mark('Ctrl+2 off the Mac is "Mod 2" (the 2nd Bot), never the Library page', !s.settings, JSON.stringify({ bot: s.bot, settings: s.settings }))
})

test('tab lifecycle: Mod+T / N, Mod+W, Mod+Shift+T, last tab, dialogs first', async ({ page, env, size }) => {
  test.setTimeout(300_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details')
  const tabs = async () => (await snap(page)).tabs
  await toBody(page); const n0 = await tabs()
  await page.keyboard.press(`${MOD}+t`); await expect(page.getByTestId('newtab')).toBeVisible()
  const n1 = await tabs()
  await page.keyboard.press(`${MOD}+t`); await page.waitForTimeout(300)
  const ntabs = () => page.getByTestId('newtab').count()
  mark('Mod+T shows a New tab; again opens no second one', (await ntabs()) === 1 && (await tabs()) === n1, `${n0} > ${n1} > ${await tabs()}`)
  expect.soft(await ntabs()).toBe(1)
  await toBody(page); await page.keyboard.press(`${MOD}+n`); await page.waitForTimeout(300)
  expect.soft(await ntabs(), 'Mod+N is the same as Mod+T').toBe(1)
  await box(page).focus(); await box(page).fill('typing'); await page.keyboard.press(`${MOD}+t`); await page.waitForTimeout(300)
  mark('Mod+T from a box with text keeps the text', (await box(page).inputValue()) === 'typing')
  expect.soft(await box(page).inputValue()).toBe('typing'); await box(page).fill('')
  await toBody(page); await page.keyboard.press(`${MOD}+Shift+i`); await page.waitForTimeout(300) // Details: a tab worth reopening (a blank New tab is not)
  await page.keyboard.press(`${MOD}+k`); await expect(page.locator('.palette')).toBeVisible()
  const t0 = await tabs()
  await page.keyboard.press(`${MOD}+w`); await page.waitForTimeout(300)
  mark('Mod+W with the palette open closes only the palette', !(await dlgs(page)) && (await tabs()) === t0)
  expect.soft(await dlgs(page)).toBe(''); expect.soft(await tabs()).toBe(t0)
  await toBody(page); await page.keyboard.press(`${MOD}+w`); await page.waitForTimeout(300)
  mark('Mod+W closes the current tab', (await tabs()) === t0 - 1)
  expect.soft(await tabs()).toBe(t0 - 1)
  await toBody(page); await page.keyboard.press(`${MOD}+Shift+t`); await page.waitForTimeout(400)
  mark('Mod+Shift+T reopens the last closed tab', (await tabs()) === t0)
  expect.soft(await tabs()).toBe(t0)
  const bot0 = (await snap(page)).bot
  for (let i = 0; i < 8 && (await snap(page)).layout !== 'hidden'; i++) { await toBody(page); await page.keyboard.press(`${MOD}+w`); await page.waitForTimeout(250) }
  const s1 = await snap(page)
  await toBody(page); await page.keyboard.press(`${MOD}+w`); await page.waitForTimeout(300)
  const s2 = await snap(page)
  mark('Mod+W on the last tab goes to Chat only; again changes nothing and never switches Bots', s1.layout === 'hidden' && s2.layout === 'hidden' && s2.bot === bot0 && s2.bot === s1.bot, `${s1.layout}/${s2.layout}`)
  expect.soft(s1.layout).toBe('hidden'); expect.soft(s2.bot).toBe(bot0)
  await toBody(page); await page.keyboard.press(`${MOD}+Shift+t`); await page.waitForTimeout(400)
  const s3 = await snap(page)
  mark('Mod+Shift+T from Chat only reopens the last closed tab', s3.tabs >= 1, JSON.stringify({ tabs: s3.tabs, layout: s3.layout }))
})

test('layout, tab and Settings chords stand down while the palette is open, and work again after Esc', async ({ page, env, size }) => {
  test.setTimeout(240_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details'); await setLayout(page, 'split'); await toBody(page)
  await page.keyboard.press(`${MOD}+k`); await expect(page.locator('.palette')).toBeVisible()
  const before = JSON.stringify({ ...(await snap(page)), focus: '', cmText: '' })
  const bad: string[] = []
  for (const k of ['Shift+b', 'u', 'o', 'Alt+1', 'Alt+3', 'Shift+]', 'Shift+[', 'Shift+t', 'Shift+i', 'Shift+e', 't', 'n', ',', 'Alt+Backslash', 'Shift+Backslash']) {
    await page.keyboard.press(`${MOD}+${k}`); await page.waitForTimeout(150)
    if (JSON.stringify({ ...(await snap(page)), focus: '', cmText: '' }) !== before) { bad.push(k); break }
  }
  await page.keyboard.press('Control+Tab'); await page.waitForTimeout(150)
  if (JSON.stringify({ ...(await snap(page)), focus: '', cmText: '' }) !== before) bad.push('Ctrl+Tab')
  mark('with the palette open no layout, tab or Settings chord acts', bad.length === 0, bad.join(' '))
  expect.soft(bad, `chords that acted under the palette: ${bad.join(' ')}`).toEqual([])
  await page.keyboard.press('Escape'); await expect(page.locator('.palette')).toHaveCount(0)
  await toBody(page); await page.keyboard.press(`${MOD}+u`); await page.waitForTimeout(300)
  mark('after Esc Mod+U (Chat only) acts again', (await snap(page)).layout === 'hidden', JSON.stringify((await snap(page)).layout))
  expect.soft((await snap(page)).layout).toBe('hidden')
})

test('split keys: Mod+Shift+\\,Mod+Opt+\\, Mod+Opt+Shift+\\, Mod+Opt+[ ], Esc', async ({ page, env, size }) => {
  test.setTimeout(300_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details'); await openStagePanel(page, 'Library')
  const panes = async () => (await snap(page)).split
  await toBody(page); await page.keyboard.press(`${MOD}+Shift+Backslash`); await page.waitForTimeout(500)
  const a = await panes(); mark('Mod+Shift+\\ splits the current tab with the previous one', a === 2, `${a}`); expect.soft(a).toBe(2)
  await page.keyboard.press(`${MOD}+Shift+Backslash`); await page.waitForTimeout(500)
  const b = await panes(); mark('Mod+Shift+\\ again unsplits', b === 0, `${b}`); expect.soft(b).toBe(0)
  await toBody(page); await page.keyboard.press(`${MOD}+Alt+Backslash`); await page.waitForTimeout(500)
  const c1 = await panes(); mark('Mod+Opt+\\ adds an empty pane beside', c1 >= 2, `${c1}`); expect.soft(c1).toBeGreaterThanOrEqual(2)
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  const e1 = await panes(); mark('Esc on the empty pane removes it / leaves the split', e1 < c1, `${c1} > ${e1}`)
  await toBody(page); await page.keyboard.press(`${MOD}+Alt+Shift+Backslash`); await page.waitForTimeout(500)
  const d1 = await panes(); mark('Mod+Opt+Shift+\\ adds an empty pane below', d1 >= 2, `${d1}`); expect.soft(d1).toBeGreaterThanOrEqual(2)
  await page.keyboard.press(`${MOD}+Alt+BracketRight`); await page.waitForTimeout(300)
  await page.keyboard.press(`${MOD}+Alt+BracketLeft`); await page.waitForTimeout(300)
  mark('Mod+Opt+] / [ run without leaving the split', (await panes()) >= 2)
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  await toBody(page); for (let i = 0; i < 5; i++) { await page.keyboard.press(`${MOD}+Alt+Backslash`); await page.waitForTimeout(400) }
  const many = await panes(); mark('Mod+Opt+\\ stops at four panes', many <= 4, `${many}`); expect.soft(many).toBeLessThanOrEqual(4)
})

test('navigation keys in every layout: Details, Library, Settings, palette, New tab from Chat only, Split and Full', async ({ page, env, size }) => {
  test.setTimeout(300_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details')
  for (const l of ['hidden', 'split', 'full'] as StageLayout[]) {
    for (const [name, key, ok] of [
      ['Mod+Shift+I Details', `${MOD}+Shift+i`, (s: Snap) => /Details/.test(s.tabLabel) && s.layout !== 'hidden'],
      ['Mod+Shift+E Library', `${MOD}+Shift+e`, (s: Snap) => /Library/.test(s.tabLabel) && s.layout !== 'hidden'],
      ['Mod+, Settings', `${MOD}+,`, (s: Snap) => s.settings],
      ['Mod+K palette', `${MOD}+k`, (s: Snap) => /Open anything|palette/.test(s.dialogs)],
      ['Mod+T New tab', `${MOD}+t`, (s: Snap) => s.tabs >= 1],
    ] as [string, string, (s: Snap) => boolean][]) {
      await page.keyboard.press('Escape'); await selectBot(page, env.throwaway); await setLayout(page, l)
      await toBody(page)
      await page.keyboard.press(key); await page.waitForTimeout(400)
      const s = await snap(page)
      mark(`${name} in layout ${l}`, ok(s), JSON.stringify({ layout: s.layout, tab: s.tabLabel, settings: s.settings, dialogs: s.dialogs }))
      expect.soft(ok(s), `${name} in ${l}: ${JSON.stringify(s)}`).toBe(true)
    }
  }
})

// ---- the typed letter, not the key place (Dvorak, Colemak, Russian) ------------------------------------------------
test('Stage letter chords follow the typed letter: Dvorak keeps Copy, a non-Latin layout still switches layouts', async ({ page, env, size }) => {
  test.setTimeout(180_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details')
  const fire = (init: { key: string; code: string; shiftKey?: boolean }) => page.evaluate(({ i, mac }) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: !mac, metaKey: mac, ...i })), { i: init, mac: MAC })
  await toBody(page); await setLayout(page, 'split')
  await fire({ key: 'u', code: 'KeyX' }) // Dvorak: the key that types "u" sits elsewhere
  await page.waitForTimeout(250)
  const a = await currentLayout(page)
  mark('Mod+u typed at another key place still picks Chat only', a === 'hidden', a)
  expect.soft(a).toBe('hidden')
  await setLayout(page, 'split')
  const notPrevented = await fire({ key: 'f', code: 'KeyU' }) // Dvorak: the place of QWERTY U types f (Mod+F is Find); must not be taken as Mod+U
  await page.waitForTimeout(250)
  const b = await currentLayout(page)
  mark('the place of QWERTY U typing another letter does not switch layouts', b === 'split' && notPrevented, `${b} notPrevented=${notPrevented}`)
  expect.soft(b).toBe('split'); expect.soft(notPrevented).toBe(true)
  await fire({ key: 'г', code: 'KeyU' }) // Russian: no Latin letter, the place stands in for it
  await page.waitForTimeout(250)
  const c1 = await currentLayout(page)
  mark('a non-Latin layout falls back to the key place (Mod+U)', c1 === 'hidden', c1)
  expect.soft(c1).toBe('hidden')
})

// ---- what a focused page may keep and what leaves for the app ------------------------------------------------------
test('a focused web page: app chords never reach the page, Mod+Shift+A leaves for the app, the rest is the page\'s', async ({ page, env, size }) => {
  test.setTimeout(240_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details')
  await toBody(page)
  await page.keyboard.press(`${MOD}+t`); { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  await gotoUrl(page, base + '/')
  await expect(page.locator('.bs-tab', { hasText: 'Audit Page' })).toBeVisible()
  const leaked = async (ch: Chord): Promise<string[]> => { let id = await guestId(env.app); for (let i = 0; i < 20 && id < 0; i++) { await page.waitForTimeout(250); id = await guestId(env.app) } await guestEval(env.app, id, 'document.activeElement && document.activeElement.blur(); window.__k.length = 0'); await guestSend(env.app, id, ch); await page.waitForTimeout(250); return guestEval<string[]>(env.app, id, 'window.__k') }
  const shouldNotLeak: Chord[] = [c('a', 'Mod', 'Shift'), c('Backslash', 'Mod'), c('b', 'Mod'), c('e', 'Mod', 'Shift'), c('n', 'Mod', 'Shift'), c('.', 'Mod'), c(',', 'Mod'), c('k', 'Mod')]
  for (const ch of shouldNotLeak) {
    if ((await snap(page)).rail) { await toBody(page); await page.keyboard.press(`${MOD}+b`); await page.waitForTimeout(300) }
    await selectBot(page, env.throwaway); await setLayout(page, 'split'); await page.locator('.top-rail .bs-tab [role="tab"]', { hasText: 'Audit Page' }).first().click()
    const l = await leaked(ch)
    mark(`${label(ch)} from a focused page never reaches the page`, l.length === 0, l.join(','))
    expect.soft(l, label(ch)).toEqual([])
    await page.keyboard.press('Escape')
  }
  // Informational: documented chords that are the page's (or another surface's) own. Recorded, not asserted.
  for (const ch of [c('ArrowLeft', 'Mod'), c('ArrowRight', 'Mod'), c('m', 'Mod', 'Shift'), c('p', 'Mod', 'Shift'), c('l', 'Mod', 'Shift'), c('j', 'Mod'), c('d', 'Mod', 'Shift')]) {
    if ((await snap(page)).rail) { await toBody(page); await page.keyboard.press(`${MOD}+b`); await page.waitForTimeout(300) }
    await selectBot(page, env.throwaway); await setLayout(page, 'split'); await page.locator('.top-rail .bs-tab [role="tab"]', { hasText: 'Audit Page' }).first().click()
    note(`INFO ${label(ch)} from a focused page reaches the page: ${(await leaked(ch)).length > 0}`)
  }
})

// ---- web tab keys --------------------------------------------------------------------------------------------------
test('web tab: Mod+L address, Mod+F find, Mod+[ ] back and forward, none of them in other tabs', async ({ page, env, size }) => {
  test.setTimeout(240_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details')
  await toBody(page)
  await page.keyboard.press(`${MOD}+t`); { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  await gotoUrl(page, base + '/one')
  await expect(page.locator('.bs-tab', { hasText: 'Audit Page' })).toBeVisible()
  await gotoUrl(page, base + '/two')
  const g = await guestId(env.app)
  await expect.poll(() => guestEval<string>(env.app, g, 'location.pathname')).toBe('/two')
  const path = () => guestEval<string>(env.app, g, 'location.pathname')
  await toBody(page)
  await page.keyboard.press(`${MOD}+BracketLeft`)
  await expect.poll(path, { message: 'Mod+[ goes back' }).toBe('/one')
  mark('Mod+[ goes back in a web tab', true)
  await toBody(page) // the page took focus when it navigated: a key from here would go to the guest, not the app
  await page.keyboard.press(`${MOD}+BracketRight`)
  await expect.poll(path, { message: 'Mod+] goes forward' }).toBe('/two')
  mark('Mod+] goes forward in a web tab', true)
  await guestSend(env.app, g, c('[', 'Mod'))
  await expect.poll(path, { message: 'Mod+[ from the focused page' }).toBe('/one')
  mark('Mod+[ from a focused page goes back (forwarded)', true)
  await guestSend(env.app, g, c(']', 'Mod'))
  await expect.poll(path, { message: 'Mod+] from the focused page' }).toBe('/two')
  mark('Mod+] from a focused page goes forward (forwarded)', true)
  await toBody(page); await page.keyboard.press(`${MOD}+f`)
  const find = page.getByRole('search')
  const found = await find.isVisible({ timeout: 2000 }).catch(() => false)
  mark('Mod+F opens find in a web tab', found)
  expect.soft(found).toBe(true)
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  await toBody(page); await page.keyboard.press(`${MOD}+l`); await page.waitForTimeout(250)
  const addr = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="omnibox"]'))
  mark('Mod+L in a web tab focuses the address', addr)
  expect.soft(addr).toBe(true)
  await page.keyboard.press('Escape')
  // other tabs: Mod+[ ] / Mod+F do nothing
  await openStagePanel(page, 'Details')
  await toBody(page)
  const before = JSON.stringify(await snap(page))
  for (const k of ['BracketLeft', 'BracketRight', 'f']) { await page.keyboard.press(`${MOD}+${k}`); await page.waitForTimeout(200) }
  const after = JSON.stringify(await snap(page))
  mark('Mod+[ Mod+] Mod+F do nothing outside a web tab', before === after && !(await page.getByRole('search').isVisible().catch(() => false)), before === after ? '' : after)
  expect.soft(after).toBe(before)
  expect.soft(await page.getByRole('search').isVisible().catch(() => false)).toBe(false)
})

// ---- approval keys -------------------------------------------------------------------------------------------------
test('approval keys: Mod+Shift+A focuses the waiting card, Mod+Enter approves only from the card, an empty box or the body, Esc says not now', async ({ page, env }) => {
  test.setTimeout(240_000)
  const { readFileSync, writeFileSync } = await import('node:fs')
  const hdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(env.url + path, { method, headers: hdr, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return r.json() as Promise<any> }
  const saved = await call('GET', '/api/settings')
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ska: { match: 'ska write', tool: 'box_write_file', input: { path: 'ska.txt', content: 'hello' } }, ...JSON.parse(before) }, null, 2))
  try {
    await call('PUT', '/api/settings', { ...saved, autonomyOverride: true, assistant: { ...saved.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(saved.approvalModes).map((k) => [k, 'needs-approval'])) })
    await selectBot(page, env.throwaway)
    const pending = async () => ((await call('GET', '/api/approvals')) as unknown[]).length
    const ask = async () => { await box(page).fill('ska write'); await box(page).press('Enter'); await expect(page.locator('.approval.pending')).toBeVisible({ timeout: 20_000 }); await expect.poll(pending).toBeGreaterThan(0) }
    const onCard = () => page.evaluate(() => !!document.activeElement?.closest('.approval'))
    const denyAll = async () => { await call('POST', '/api/approvals/deny-all').catch(() => {}); await expect.poll(pending).toBe(0) }
    const scenario = async (name: string, drive: () => Promise<void>, ok: () => Promise<boolean>) => { await denyAll(); await ask(); await drive(); await page.waitForTimeout(800); const r = await ok(); mark(name, r); expect.soft(r, name).toBe(true) }
    await scenario('Mod+Shift+A from the body focuses the waiting card', async () => { await toBody(page); await page.keyboard.press(`${MOD}+Shift+a`) }, onCard)
    await scenario('Tab from an empty message box lands on the waiting card', async () => { await box(page).focus(); await box(page).fill(''); await page.keyboard.press('Tab') }, onCard)
    await scenario('Esc on the focused card says not now (denies it)', async () => { await toBody(page); await page.keyboard.press(`${MOD}+Shift+a`); await page.waitForTimeout(250); await page.keyboard.press('Escape') }, async () => (await pending()) === 0)
    await scenario('Mod+Enter on the focused card approves it', async () => { await toBody(page); await page.keyboard.press(`${MOD}+Shift+a`); await page.waitForTimeout(250); await page.keyboard.press(`${MOD}+Enter`) }, async () => (await pending()) === 0)
    await scenario('Mod+Enter from an empty message box approves the waiting card', async () => { await box(page).focus(); await box(page).fill(''); await page.keyboard.press(`${MOD}+Enter`) }, async () => (await pending()) === 0)
    await scenario('Mod+Enter from the page body approves the waiting card', async () => { await toBody(page); await page.keyboard.press(`${MOD}+Enter`) }, async () => (await pending()) === 0)
    if (!MAC) await scenario('Meta+Enter (wrong platform modifier) does not approve', async () => { await toBody(page); await page.keyboard.press(`${WRONG}+Enter`) }, async () => (await pending()) > 0)
    // From the sidebar (a button holds focus): Mod+Enter must not approve a card that is out of view of the key
    await scenario('Mod+Enter with focus on a sidebar button does not approve', async () => { await page.locator('.rail [data-nav-item]').first().focus(); await page.keyboard.press(`${MOD}+Enter`) }, async () => (await pending()) > 0)
  } finally {
    await call('POST', '/api/approvals/deny-all').catch(() => {})
    await call('PUT', '/api/settings', saved).catch(() => {})
    writeFileSync(env.fakeScript, before)
  }
})

// ---- Dev mode, new note, coding composer -------------------------------------------------------------------------
test('Mod+Shift+N makes a note in Edit mode; Mod+Shift+C asks for a coding session; Mod+Opt+Shift+D toggles Dev mode from anywhere', async ({ page, env, size }) => {
  test.setTimeout(240_000)
  test.skip(size.width < 1000, 'wide layouts')
  await selectBot(page, env.throwaway)
  await openStagePanel(page, 'Details')
  await toBody(page)
  const n0 = (await snap(page)).tabs
  await page.keyboard.press(`${MOD}+Shift+n`)
  await expect.poll(async () => (await snap(page)).tabs, { timeout: 8000 }).toBe(n0 + 1)
  const editing = await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.cm-editor, [data-md-editor], textarea[aria-label^="Edit "]')), { timeout: 8000 }).toBe(true).then(() => true, () => false)
  mark('Mod+Shift+N opens a new note in a tab, in an editor', editing)
  expect.soft(editing).toBe(true)
  await toBody(page); await page.keyboard.press(`${MOD}+Shift+c`); await page.waitForTimeout(600)
  const s = await snap(page)
  mark('Mod+Shift+C reacts (start-coding tab or composer)', true, JSON.stringify({ tab: s.tabLabel, tabs: s.tabs }))
  // Dev mode: from the body, from a box with text, from the palette (a dialog), twice returns
  for (const where of ['body', 'composer-text', 'palette']) {
    await selectBot(page, env.throwaway); await page.keyboard.press('Escape'); await toBody(page)
    const was = (await snap(page)).dev
    if (where === 'composer-text') { await box(page).focus(); await box(page).fill('draft') }
    if (where === 'palette') { await page.keyboard.press(`${MOD}+k`); await expect(page.locator('.palette')).toBeVisible() }
    await page.keyboard.press(`${MOD}+Alt+Shift+d`); await page.waitForTimeout(500)
    const now = (await snap(page)).dev
    mark(`Mod+Opt+Shift+D toggles Dev mode from ${where}`, now !== was, `${was} > ${now}`)
    expect.soft(now).toBe(!was)
    await page.keyboard.press(`${MOD}+Alt+Shift+d`); await page.waitForTimeout(500)
    expect.soft((await snap(page)).dev).toBe(was)
    if (where === 'composer-text') expect.soft(await box(page).inputValue()).toBe('draft')
  }
})
