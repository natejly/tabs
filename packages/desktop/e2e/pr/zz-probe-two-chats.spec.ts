// Triage probe (audit-1219): facts about the kept-alive hidden chat. Not for merge.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const OUT = process.env.PROBE_OUT ?? '/tmp/probe-two-chats.jsonl'
const note = (k: string, v: unknown) => appendFileSync(OUT, JSON.stringify({ k, v }) + '\n')
const MAC = process.platform === 'darwin'
const MOD = MAC ? 'Meta' : 'Control'
const hdr = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => { const r = await fetch(env.url + path, { method, headers: hdr(env), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return r.json().catch(() => ({})) as Promise<any> }
const selectBot = async (page: Page, id: string) => { await page.locator(`.rail-bot[data-id="${id}"]`).click(); await page.waitForTimeout(300) }
const shownBox = (page: Page) => page.locator('.cs-chat .chat:not([hidden] *) .composer textarea')
const toBody = async (page: Page) => { await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) }
const bots = async (env: { url: string; token: string }) => (await call(env, 'GET', '/api/agents')) as { id: string; name: string; isMain?: boolean }[]

test('probe A: DOM facts, selector counts, inertness, duplicate ids', async ({ page, env }) => {
  const all = await bots(env)
  const main = all.find((b) => b.isMain)
  note('A.main', main)
  const before = await page.evaluate(() => ({ chats: document.querySelectorAll('.chat').length, composers: document.querySelectorAll('.composer').length }))
  note('A.afterBoot', before)
  await selectBot(page, env.throwaway)
  await expect(shownBox(page)).toBeVisible()
  const dom = await page.evaluate(() => {
    const kids = [...document.querySelectorAll('.cs-chat-in > *')].map((el) => ({ tag: el.tagName, cls: el.className, hidden: el.hasAttribute('hidden'), style: el.getAttribute('style'), display: getComputedStyle(el).display, chat: el.querySelector('.chat')?.getAttribute('aria-label') ?? null }))
    const hid = document.querySelector('.cs-chat-in > div[hidden]')
    const classes = new Set<string>(), testids = new Set<string>(), labels = new Set<string>(), placeholders = new Set<string>(), ids = new Set<string>(), roles = new Set<string>()
    for (const el of hid?.querySelectorAll('*') ?? []) {
      for (const c of el.classList) classes.add(c)
      const t = el.getAttribute('data-testid'); if (t) testids.add(t)
      const l = el.getAttribute('aria-label'); if (l) labels.add(l)
      const p = el.getAttribute('placeholder'); if (p) placeholders.add(p)
      if (el.id) ids.add(el.id)
      const r = el.getAttribute('role'); if (r) roles.add(r)
    }
    const idCount = new Map<string, number>()
    for (const el of document.querySelectorAll('[id]')) idCount.set(el.id, (idCount.get(el.id) ?? 0) + 1)
    const ta = hid?.querySelector('textarea') as HTMLTextAreaElement | null
    const prev = document.activeElement
    ta?.focus()
    const focusTook = document.activeElement === ta
    ;(prev as HTMLElement | null)?.focus?.()
    const anims = document.getAnimations().filter((a) => ((a.effect as KeyframeEffect | null)?.target as Element | null)?.closest?.('[hidden]')).length
    return {
      kids, classes: [...classes].sort(), testids: [...testids].sort(), labels: [...labels].sort(), placeholders: [...placeholders], ids: [...ids], roles: [...roles],
      dupIds: [...idCount].filter(([, n]) => n > 1), hiddenFocusTook: focusTook, hiddenOffsetParent: !!ta?.offsetParent, hiddenInert: !!ta?.closest('[inert]'), animsInHidden: anims,
      hiddenTabbable: [...(hid?.querySelectorAll('a[href],button,input,textarea,select,[tabindex]') ?? [])].filter((e) => (e as HTMLElement).offsetParent !== null).length,
    }
  })
  note('A.dom', dom)
  const count = async (sel: string) => page.locator(sel).count()
  note('A.counts', {
    '.composer': await count('.composer'), '.composer textarea': await count('.composer textarea'), '.transcript': await count('.transcript'), '.chat': await count('.chat'),
    'SHOWN .cs-chat .chat:not([hidden] *)': await count('.cs-chat .chat:not([hidden] *)'),
    'SHOWN composer': await count('.cs-chat .chat:not([hidden] *) .composer'),
    ':not([hidden]) > .chat-layout > .chat': await count(':not([hidden]) > .chat-layout > .chat'),
    '.cs-chat .chat:visible': await count('.cs-chat .chat:visible'),
    'filter visible': await page.locator('.cs-chat .chat').filter({ visible: true }).count(),
    "getByRole region /^Chat with/": await page.getByRole('region', { name: /^Chat with/ }).count(),
    "getByRole region includeHidden": await page.getByRole('region', { name: /^Chat with/, includeHidden: true }).count(),
    "getByLabel('Message', exact)": await page.getByLabel('Message', { exact: true }).count(),
    "getByRole textbox Message": await page.getByRole('textbox', { name: 'Message' }).count(),
    "getByPlaceholder(/^Message/)": await page.getByPlaceholder(/^Message/).count(),
    "getByRole log": await page.getByRole('log').count(),
    'native qs SHOWN': await page.evaluate(() => document.querySelectorAll('.cs-chat .chat:not([hidden] *) .composer textarea').length),
  })
  // Settings: the whole chat view is kept mounted (hidden) too.
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.waitForTimeout(500)
  note('A.inSettings', {
    '.composer': await count('.composer'), 'SHOWN composer': await count('.cs-chat .chat:not([hidden] *) .composer'), '.cs-chat .chat:visible': await count('.cs-chat .chat:visible'),
    wrapper: await page.evaluate(() => { const w = document.querySelector('.chat-stage')?.parentElement; return w ? { tag: w.tagName, hidden: w.hasAttribute('hidden'), display: getComputedStyle(w).display } : null }),
  })
})

test('probe B: Mod+Enter from the page body approves a card in a hidden chat', async ({ page, env }) => {
  test.setTimeout(180_000)
  const saved = await call(env, 'GET', '/api/settings')
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ pb: { match: 'pb write', tool: 'box_write_file', input: { path: 'pb.txt', content: 'hello' } }, ...JSON.parse(before) }, null, 2))
  const pending = async () => ((await call(env, 'GET', '/api/approvals')) as unknown[]).length
  const other = (await bots(env)).find((b) => b.name === 'Bot 01')!
  try {
    await call(env, 'PUT', '/api/settings', { ...saved, autonomyOverride: true, assistant: { ...saved.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(saved.approvalModes).map((k) => [k, 'needs-approval'])) })
    const ask = async () => {
      await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
      await selectBot(page, env.throwaway)
      await shownBox(page).fill('pb write'); await shownBox(page).press('Enter')
      await expect(page.locator('.cs-chat .chat:not([hidden] *) .approval.pending')).toBeVisible({ timeout: 30_000 })
      await expect.poll(pending).toBeGreaterThan(0)
    }
    // B1: another Bot's chat is shown, focus on the page body.
    await ask()
    await selectBot(page, other.id)
    await expect(shownBox(page)).toHaveAttribute('placeholder', /^Message Bot 01/)
    const state = await page.evaluate(() => ({ pendingCards: document.querySelectorAll('.approval.pending').length, visibleCards: [...document.querySelectorAll('.approval.pending')].filter((e) => (e as HTMLElement).offsetParent !== null).length }))
    note('B1.state', state)
    await toBody(page)
    await page.keyboard.press(`${MOD}+Enter`)
    await page.waitForTimeout(1500)
    note('B1.pendingAfterModEnterOnBody', await pending())
    const tr = await call(env, 'GET', `/api/agents/${env.throwaway}/transcript?limit=50`).catch(() => null)
    note('B1.approvalEntries', JSON.stringify(tr).match(/"status":"(approved|denied|pending|expired)"/g))
    // B2: Tab from the shown Bot's empty composer while the hidden chat has a pending card.
    await ask()
    await selectBot(page, other.id)
    await shownBox(page).focus(); await shownBox(page).fill('')
    await page.keyboard.press('Tab')
    await page.waitForTimeout(300)
    note('B2.afterTabWithHiddenPending', await page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return { tag: a?.tagName, label: a?.getAttribute('aria-label'), placeholder: a?.getAttribute('placeholder'), cls: a?.className } }))
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await expect.poll(pending).toBe(0)
    await page.waitForTimeout(800)
    await shownBox(page).focus(); await shownBox(page).fill('')
    await page.keyboard.press('Tab')
    await page.waitForTimeout(300)
    note('B2.afterTabControl', await page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return { tag: a?.tagName, label: a?.getAttribute('aria-label'), placeholder: a?.getAttribute('placeholder'), cls: a?.className } }))
    // B3: Mod+Shift+A while the only waiting card is in a hidden chat.
    await ask()
    await selectBot(page, other.id)
    await toBody(page)
    await page.keyboard.press(`${MOD}+Shift+a`)
    await page.waitForTimeout(300)
    note('B3.afterFocusApproval', await page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return { tag: a?.tagName, inApproval: !!a?.closest('.approval'), visible: !!a?.offsetParent } }))
    // B4: Settings view (the whole chat view is kept mounted): Mod+Enter on the body.
    await ask()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.waitForTimeout(600)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    note('B4.focusBefore', await page.evaluate(() => document.activeElement?.tagName))
    await page.keyboard.press(`${MOD}+Enter`)
    await page.waitForTimeout(1500)
    note('B4.pendingAfterModEnterInSettings', await pending())
  } finally {
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', saved).catch(() => {})
    writeFileSync(env.fakeScript, before)
  }
})

test('probe C: Opt+Up in a short shown chat, and a slash popup left open across a Bot switch', async ({ page, env }) => {
  test.setTimeout(180_000)
  const other = (await bots(env)).find((b) => b.name === 'Bot 02')!
  // A hidden chat with messages, a shown short chat with messages.
  await selectBot(page, env.throwaway)
  await shownBox(page).fill('probe c one'); await shownBox(page).press('Enter')
  await expect(page.locator('.cs-chat .chat:not([hidden] *) .assistant').last()).toBeVisible({ timeout: 30_000 })
  await selectBot(page, other.id)
  await shownBox(page).fill('probe c two'); await shownBox(page).press('Enter')
  await expect(page.locator('.cs-chat .chat:not([hidden] *) .assistant').last()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  await shownBox(page).focus(); await shownBox(page).fill('')
  await page.keyboard.press('Alt+ArrowUp')
  const flash = await page.evaluate(() => [...document.querySelectorAll('.msg-flash')].map((el) => ({ inHidden: !!el.closest('[hidden]'), chat: el.closest('.chat')?.getAttribute('aria-label'), text: (el.textContent ?? '').slice(0, 40) })))
  note('C1.flashAfterAltUp', flash)
  note('C1.shownNavMsgs', await page.evaluate(() => ({ shown: document.querySelectorAll('.cs-chat .chat:not([hidden] *) [data-nav-msg]').length, all: document.querySelectorAll('[data-nav-msg]').length, shownScrolls: (() => { const t = document.querySelector('.cs-chat .chat:not([hidden] *) .transcript') as HTMLElement; return t.scrollHeight > t.clientHeight + 1 })() })))
  // C2: a slash popup open in Bot 02; the app is sent to another Bot without a pointer press (what a notification click does: main sends desktop:navigate).
  await shownBox(page).fill('/')
  await expect(page.locator('.slash-list')).toBeVisible()
  await env.app.evaluate(({ BrowserWindow }, id) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; w.webContents.send('desktop:navigate', `chat:${id}`) }, env.throwaway)
  await expect(shownBox(page)).toHaveAttribute('placeholder', /^Message Throwaway/)
  await page.waitForTimeout(500)
  note('C2.popupAfterSwitch', await page.evaluate(() => [...document.querySelectorAll('.slash-list')].map((el) => { const r = el.getBoundingClientRect(); return { visible: (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === 'fixed', display: getComputedStyle(el).display, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], label: el.getAttribute('aria-label'), opts: el.querySelectorAll('[role="option"]').length } })))
  if (process.env.PROBE_SHOTS) await page.screenshot({ path: `${process.env.PROBE_SHOTS}/c2-stuck-popup.png` })
  await shownBox(page).focus()
  await page.keyboard.press(`${MOD}+k`)
  await page.waitForTimeout(500)
  note('C2.paletteOpensWithStuckPopup', await page.locator('.palette').count())
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  note('C2.popupAfterEscape', await page.locator('.slash-list').count())
  await page.keyboard.press('Escape')
})

test('probe D: what the hidden chat still does (fetches, streams) while another Bot is shown', async ({ page, env }) => {
  test.setTimeout(180_000)
  const all = await bots(env)
  const main = all.find((b) => b.isMain)!
  await page.evaluate(() => {
    const w = window as any
    w.__log = [] as { t: number; u: string }[]
    const orig = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => { const u = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url; w.__log.push({ t: Date.now(), u: `${(init?.method ?? 'GET').toUpperCase()} ${new URL(u, location.href).pathname}` }); return orig(input, init) }
    w.__es = [] as { u: string; open: number; closed?: number }[]
    const ES = window.EventSource
    window.EventSource = new Proxy(ES, { construct(t, args) { const es = new t(...(args as [string])); const rec = { u: String(args[0]).replace(/token=[^&]+/, 'token=x'), open: Date.now() } as { u: string; open: number; closed?: number }; w.__es.push(rec); const c = es.close.bind(es); es.close = () => { rec.closed = Date.now(); c() }; return es } })
  })
  // Give the main Bot a transcript, then hide it behind the Throwaway.
  await selectBot(page, main.id)
  await shownBox(page).fill('probe d main'); await shownBox(page).press('Enter')
  await expect(page.locator('.cs-chat .chat:not([hidden] *) .assistant').last()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(2000)
  await selectBot(page, env.throwaway)
  await page.waitForTimeout(1500)
  await page.evaluate(() => { (window as any).__log.length = 0; (window as any).__mark = Date.now() })
  await page.waitForTimeout(25_000)
  const res = await page.evaluate((id) => {
    const w = window as any
    const by = new Map<string, number>()
    for (const r of w.__log as { u: string }[]) by.set(r.u, (by.get(r.u) ?? 0) + 1)
    return { total: w.__log.length, forHiddenBot: [...by].filter(([u]) => u.includes(id)), top: [...by].sort((a, b) => b[1] - a[1]).slice(0, 25), streams: (w.__es as { u: string; open: number; closed?: number }[]).map((s) => ({ u: s.u.slice(0, 160), open: !s.closed, forHidden: s.u.includes(id) })) }
  }, main.id)
  note('D.idle25s', res)
})
