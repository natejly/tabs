import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { markPrivateSession } from '../main/privateSession'

// sec-2-02 behaviour: confirmExternal's "Always allow" from a Private tab stays in memory; a Default answer still reaches the file. Needs --experimental-test-module-mocks (see package.json test).
const userData = mkdtempSync(join(tmpdir(), 'private-allow-'))
const opened: string[] = []
let boxes = 0, checked = true
const dialog = { showMessageBox: async () => { boxes++; return { response: 0, checkboxChecked: checked } }, showMessageBoxSync: () => 0 }
const here = (p: string) => new URL(p, import.meta.url).href
mock.module('electron', { namedExports: { app: { getPath: () => userData, on() {} }, BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] }, dialog, nativeTheme: {}, shell: { openExternal: (u: string) => { opened.push(u) } } } })
for (const m of ['window', 'web', 'downloads', 'botAuth']) mock.module(here(`../main/${m}.ts`), { namedExports: { wantVibrancy: () => false, windowBg: () => '#ffffff', isBotSession: () => false, isWebSession: () => true, activeDownloads: () => 0, botAuth: new Map() } })

const wc = (session: object, url = 'https://zoom.example/join') => ({ id: 1, session, getURL: () => url, hostWebContents: null }) as never
const link = 'zoommtg://zoom.us/join?confno=1'
const settle = () => new Promise((r) => setTimeout(r, 20))

test('Private "Always allow" opens silently next time, writes no file, and never leaks to Default', async () => {
  const { confirmExternal } = await import('../main/pageDialogs')
  const priv = {}, def = {}
  markPrivateSession(priv as never)
  confirmExternal(wc(priv), link); await settle()
  assert.equal(boxes, 1); assert.equal(opened.length, 1)
  confirmExternal(wc(priv), link); await settle()
  assert.equal(boxes, 1, 'second Private open is silent'); assert.equal(opened.length, 2)
  assert.equal(existsSync(join(userData, 'external-allow.json')), false, 'nothing written for Private')
  confirmExternal(wc(def), link); await settle()
  assert.equal(boxes, 2, 'Default still prompts for the same origin')
  assert.equal(existsSync(join(userData, 'external-allow.json')), true, 'Default answer is persisted')
})

test('a Default-allowed origin still prompts from a Private tab', async () => {
  const { confirmExternal } = await import('../main/pageDialogs')
  const site = 'https://other.example/x', def = {}, priv = {}; markPrivateSession(priv as never)
  confirmExternal(wc(def, site), link); await settle() // Default: prompts, remembered
  confirmExternal(wc(def, site), link); await settle() // Default: silent now
  const before = boxes
  confirmExternal(wc(priv, site), link); await settle()
  assert.equal(boxes, before + 1, 'Private tab does not read the Default list')
})
