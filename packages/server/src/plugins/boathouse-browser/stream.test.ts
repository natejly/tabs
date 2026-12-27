import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { playwrightChromium } from './binary.js'
import { mayDrive, watchPrincipal } from './phonegate.js'
import { setupCommand } from './setup.js'
import { StreamExtras } from './stream.js'
import type { Session } from './session.js'

/** A file the route has written whole. */
const tmp = (body: string): string => { const f = join(mkdtempSync(join(tmpdir(), 'p77-in-')), 'up.tmp'); writeFileSync(f, body); return f }
function rig(evalValue?: unknown) {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const sent: unknown[] = []
  const s = { cdp: { async send(method: string, params: Record<string, unknown> = {}) { calls.push({ method, params }); return method === 'Runtime.evaluate' ? { result: { value: evalValue } } : {} } } } as unknown as Session
  const x = new StreamExtras(s, 'S1', (m) => sent.push(m), mkdtempSync(join(tmpdir(), 'p77-')))
  return { x, calls, sent }
}

test('dialog: opening is forwarded, answering handles it once, closing clears it for a late viewer', async () => {
  const { x, calls, sent } = rig()
  x.event({ method: 'Page.javascriptDialogOpening', sessionId: 'S1', params: { type: 'prompt', message: 'Name?', defaultPrompt: 'Bo' } })
  assert.deepEqual(sent[0], { t: 'dialog', open: true, kind: 'prompt', message: 'Name?', prompt: 'Bo' })
  assert.equal(x.current().length, 1)
  await x.answer({ t: 'dialog', accept: true, text: 'Al' })
  assert.deepEqual(calls[0], { method: 'Page.handleJavaScriptDialog', params: { accept: true, promptText: 'Al' } })
  x.event({ method: 'Page.javascriptDialogClosed', sessionId: 'S1' })
  assert.equal(x.current().length, 0)
  x.event({ method: 'Page.javascriptDialogOpening', sessionId: 'OTHER', params: { type: 'alert', message: 'x' } })
  assert.equal(sent.length, 2, 'another tab\'s dialog is not ours')
})

test('select: a click on a select sends its options; pick only works after that, with bounded integers', async () => {
  const { x, calls, sent } = rig({ multiple: false, options: [{ label: 'A', selected: true, disabled: false }, { label: 'B', selected: false, disabled: false }] })
  await x.answer({ t: 'pick', index: [1] })
  assert.equal(calls.length, 0, 'no pick without a menu')
  await x.clicked(10.4, 20.6)
  assert.equal((sent[0] as { t: string }).t, 'select')
  assert.match(String(calls[0]!.params.expression), /elementFromPoint\(10,21\)/)
  await x.answer({ t: 'pick', index: [1, -1, 1.5, 9999] })
  assert.match(String(calls[1]!.params.expression), /\)\(\[1\]\)$/)
})

test('chooser: a single-file field takes one file; none without a chooser', async () => {
  const { x, sent } = rig()
  await assert.rejects(x.stage('a.txt', tmp('x'), true), /No file chooser/)
  x.event({ method: 'Page.fileChooserOpened', sessionId: 'S1', params: { backendNodeId: 7, mode: 'selectSingle' } })
  assert.deepEqual(sent[0], { t: 'chooser', open: true, multiple: false })
  assert.equal(await x.stage('../evil name.txt', tmp('hi'), false), 1)
  await assert.rejects(x.stage('b.txt', tmp('x'), true), /one file/)
})

test('chooser: last file goes to the input and the name cannot climb out of the folder', async () => {
  const { x, calls } = rig()
  x.event({ method: 'Page.fileChooserOpened', sessionId: 'S1', params: { backendNodeId: 7, mode: 'selectMultiple' } })
  await x.stage('../a.txt', tmp('A'), false)
  await x.stage('b.txt', tmp('B'), true)
  const set = calls.find((c) => c.method === 'DOM.setFileInputFiles')!
  const files = set.params.files as string[]
  assert.equal(files.length, 2)
  assert.ok(existsSync(files[0]!) && readFileSync(files[0]!, 'utf8') === 'A')
  assert.equal(basename(dirname(dirname(files[0]!))), basename(dirname(dirname(files[1]!))), 'both land under the chooser folder, not outside it')
  assert.ok(!basename(files[0]!).includes('/'))
  assert.equal(set.params.backendNodeId, 7)
})

test('copied: the page binding reports text, capped', () => {
  const { x, sent } = rig()
  x.event({ method: 'Runtime.bindingCalled', sessionId: 'S1', params: { name: 'tabsCopied', payload: 'hello' } })
  x.event({ method: 'Runtime.bindingCalled', sessionId: 'S1', params: { name: 'other', payload: 'no' } })
  assert.deepEqual(sent, [{ t: 'copied', text: 'hello' }])
})

test('phone: watching needs the first switch and an iPhone; driving needs the second', () => {
  const ctx = (watch: boolean, control: boolean, platform = 'ios', revokedAt?: number) => ({ settings: { pluginSetting: (_p: string, k: string) => (k === 'phoneWatch' ? watch : control) }, store: () => ({ get: () => ({ id: 'p', platform, revokedAt }) }) }) as unknown as Ctx
  assert.equal(watchPrincipal(ctx(false, false), { kind: 'owner' }), 'owner')
  assert.equal(watchPrincipal(ctx(false, false), { kind: 'device', deviceId: 'p' }), undefined)
  assert.equal(watchPrincipal(ctx(true, false), { kind: 'device', deviceId: 'p' }), 'phone')
  assert.equal(watchPrincipal(ctx(true, false, 'darwin'), { kind: 'device', deviceId: 'p' }), undefined)
  assert.equal(watchPrincipal(ctx(true, false, 'ios', 5), { kind: 'device', deviceId: 'p' }), undefined)
  assert.equal(mayDrive(ctx(true, false), 'phone'), false)
  assert.equal(mayDrive(ctx(true, true), 'phone'), true)
  assert.equal(mayDrive(ctx(false, false), 'owner'), true)
})

test('setup: Linux finds the downloaded Chromium in ~/.cache; the command is pinned', () => {
  assert.deepEqual(setupCommand('linux').args.slice(0, 2), ['--yes', 'playwright@1.64.1'])
  assert.equal(setupCommand('win32').cmd, 'npx.cmd')
  const home = mkdtempSync(join(tmpdir(), 'p77-home-'))
  assert.deepEqual(playwrightChromium(home, 'linux'), [])
})
