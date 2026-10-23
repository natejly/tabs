import { test } from './fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Screenshot + inventory sweep for the declutter work. Run with SHOTS=before|after. */
const SHOTS = process.env.SHOTS ?? 'before'
const out = join(import.meta.dirname, 'artifacts', 'declutter', SHOTS)

const CONTROLS = 'input, select, textarea, button, [role=switch], [role=tab]'
/** Accessible-ish label + kind for every visible control under `sel`. */
const inventory = (page: Page, sel: string) => page.locator(sel).first().evaluate((root, q) => {
  const vis = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  return [...root.querySelectorAll(q)].filter(vis).map((e) => {
    const h = e as HTMLInputElement
    const lab = h.getAttribute('aria-label') ?? h.labels?.[0]?.textContent ?? h.closest('label')?.textContent ?? (h.textContent || '') ?? ''
    return { kind: h.getAttribute('role') ?? h.tagName.toLowerCase() + (h.type && h.tagName === 'INPUT' ? `:${h.type}` : ''), label: (lab || h.placeholder || h.title || h.id || '').replace(/\s+/g, ' ').trim().slice(0, 80) }
  })
}, CONTROLS).catch(() => [] as { kind: string; label: string }[])

const text = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean)).catch(() => [] as string[])

test('declutter: screenshots + inventory of every screen and settings page', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const project = testInfo.project.name
  mkdirSync(out, { recursive: true })
  const inv: Record<string, unknown> = {}
  let mode = 'normal'
  const shot = (name: string, target: Page | ReturnType<Page['locator']> = page) => target.screenshot({ path: join(out, `${project}-${mode}-${name}.png`) })
  const soft = async (what: string, fn: () => Promise<unknown>) => { try { await fn() } catch (e) { console.log(`skipped ${mode}/${what}: ${String(e).split('\n')[0]}`) } }
  const settle = () => page.waitForTimeout(500)
  const go = async (label: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill(label)
    await page.keyboard.press('Enter')
    await page.locator('.palette').waitFor({ state: 'detached' })
    await settle()
  }
  const setMode = async (on: boolean) => {
    await page.evaluate((v) => (window as any).desktop.setAdvancedMode(v), on)
    await page.reload(); await page.locator('.rail').waitFor(); await settle()
    mode = on ? 'tweaker' : 'normal'
  }

  try {
    for (const on of [false, true]) {
      await setMode(on)
      const m: Record<string, unknown> = (inv[mode] = {})

      // Chat + sidebar
      await soft('chat', async () => {
        await page.locator('.rail-bot').first().click(); await settle()
        await shot('chat')
        await shot('sidebar', page.locator('.rail'))
        m.rail = await inventory(page, '.rail')
        m.chat = { header: await inventory(page, '.chat'), banners: await text(page, '.banner, .hint-bar, [role=status], .badge') }
      })
      await soft('right-pane', async () => {
        await page.getByRole('button', { name: 'Chat menu' }).click()
        await page.getByRole('menuitem', { name: 'Details' }).click(); await settle()
        await shot('chat-rightpane')
        m.rightPane = await inventory(page, '.chat')
        await page.getByRole('button', { name: 'Hide details' }).click()
      })
      await soft('editor', async () => {
        await page.getByRole('button', { name: 'More', exact: true }).click()
        await page.getByRole('option', { name: 'New bot', exact: true }).click(); await settle()
        await shot('bot-editor')
        const dlg = page.locator('[role=dialog]').first()
        m.botEditor = await inventory(page, '[role=dialog]')
        const tabs = await dlg.getByRole('tab').allInnerTexts()
        for (const t of tabs.slice(1)) { await dlg.getByRole('tab', { name: t }).click(); await settle(); await shot(`bot-editor-${t.toLowerCase().replace(/\W+/g, '-')}`) }
        await page.keyboard.press('Escape'); await settle()
      })

      // Top-level destinations
      for (const [name, via] of [['inbox', 'Inbox'], ['library', 'Files']] as const) {
        await soft(name, async () => {
          const tile = page.getByRole('button', { name: via, exact: true })
          if (await tile.count()) await tile.click(); else await go(name)
          await settle(); await shot(name)
          m[name] = await inventory(page, 'main, .main, body')
        })
      }

      // Every settings page, enumerated live
      await soft('settings', async () => {
        await page.getByRole('button', { name: 'Settings', exact: true }).click(); await settle()
        const names = await page.locator('.set-nav [role=tab]').allInnerTexts()
        const pages: Record<string, unknown> = (m.settings = {})
        for (const n of names) {
          await soft(`settings ${n}`, async () => {
            await page.locator('.set-nav [role=tab]').filter({ hasText: n }).first().click(); await settle()
            const sp = page.locator('.settings-page').first()
            await sp.scrollIntoViewIfNeeded()
            const file = n.toLowerCase().replace(/\W+/g, '-')
            await sp.screenshot({ path: join(out, `${project}-${mode}-settings-${file}.png`) })
            const ctl = await inventory(page, '.settings-page')
            pages[n] = { count: ctl.length, controls: ctl }
          })
        }
        m.settingsNav = names
      })
    }
  } finally {
    await setMode(false).catch(() => {})
    writeFileSync(join(out, `inventory-${project}.json`), JSON.stringify(inv, null, 2))
  }
})
