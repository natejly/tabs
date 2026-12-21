import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { markPrivateSession } from '../main/privateSession'

// sec-2-02 behaviour: a popup "Always allow" from a Private tab stays in memory, writes no popup-allow.json, and does not cover (or read) the Default list.
const userData = mkdtempSync(join(tmpdir(), 'private-popup-'))
const tabs = new Map<number, unknown>(), handlers: Record<string, (...a: unknown[]) => unknown> = {}
class Stub { constructor(_?: unknown) {} }
mock.module('electron', { namedExports: { app: { getPath: () => userData }, BrowserWindow: Object.assign(Stub, { fromWebContents: () => null }), ipcMain: { on: (c: string, f: never) => { handlers[c] = f }, handle: (c: string, f: never) => { handlers[c] = f } }, nativeTheme: {}, screen: {}, View: Stub, WebContentsView: Stub, webContents: { fromId: (id: number) => tabs.get(id) } } })
mock.module(new URL('../main/window.ts', import.meta.url).href, { namedExports: { wantVibrancy: () => false, windowBg: () => '#ffffff' } })

const sent: { url?: string }[] = []
const host = { isDestroyed: () => false, send: (ch: string, p: { url?: string }) => { if (ch === 'web:open') sent.push(p) } }
let n = 10
function tab(session: object, url: string) {
  const wc = { id: n++, session, hostWebContents: host, isDestroyed: () => false, getURL: () => url, once() {}, on() {}, setWindowOpenHandler(f: unknown) { (wc as never as { open: unknown }).open = f } }
  tabs.set(wc.id, wc)
  return wc as never as { id: number; open: (a: unknown) => { action: string } }
}
const popup = { url: 'https://a.example/p', disposition: 'foreground-tab', features: '' }

test('Private popup Always allow is memory only; Default list is neither read nor written', async () => {
  const { installPopupHandling, installPopupIpc } = await import('../main/popups')
  installPopupIpc()
  const priv = {}; markPrivateSession(priv as never)
  const a = tab(priv, 'https://site.example/'), b = tab(priv, 'https://site.example/other'), d = tab({}, 'https://site.example/')
  for (const t of [a, b, d]) installPopupHandling(t as never, { bot: false, file: false })
  assert.equal(a.open(popup).action, 'deny'); assert.equal(sent.length, 0, 'blocked without a gesture')
  await handlers['web:popup-answer']({ sender: host }, a.id, true) // Always allow from the Private tab
  sent.length = 0
  b.open(popup)
  assert.equal(sent.length, 1, 'a second Private tab on the site now opens without a gesture')
  assert.equal(existsSync(join(userData, 'popup-allow.json')), false, 'nothing written for Private')
  sent.length = 0
  d.open(popup)
  assert.equal(sent.length, 0, 'Default tab on the same site is still blocked')
})

test('a Default-allowed site still blocks from a Private tab', async () => {
  const { installPopupHandling } = await import('../main/popups')
  const d = tab({}, 'https://def.example/'), priv = {}; markPrivateSession(priv as never)
  const p = tab(priv, 'https://def.example/')
  for (const t of [d, p]) installPopupHandling(t as never, { bot: false, file: false })
  d.open(popup)
  await handlers['web:popup-answer']({ sender: host }, d.id, true)
  assert.equal(existsSync(join(userData, 'popup-allow.json')), true, 'Default answer is persisted')
  sent.length = 0
  d.open(popup); assert.equal(sent.length, 1, 'Default now allowed')
  sent.length = 0
  p.open(popup); assert.equal(sent.length, 0, 'Private does not read the Default list')
})
