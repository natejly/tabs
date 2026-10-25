import assert from 'node:assert/strict'
import { test } from 'node:test'

// A tiny DOM: enough for screenLink (createElement, appendChild, remove, parentElement, :scope > .screen-host, dataset).
class El {
  className = ''; children: El[] = []; parentElement: El | null = null; dataset: Record<string, string> = {}
  appendChild(c: El) { c.remove(); c.parentElement = this; this.children.push(c); return c }
  removeChild(c: El) { c.remove(); return c }
  remove() { const p = this.parentElement; if (p) { p.children = p.children.filter((x) => x !== this); this.parentElement = null } }
  querySelector(q: string) { return q === 'canvas' ? (this.all().find((e) => e.className === 'canvas') ?? null) : null }
  querySelectorAll(q: string) { return q === ':scope > .screen-host' ? this.children.filter((c) => c.className === 'screen-host') : [] }
  all(): El[] { return this.children.flatMap((c) => [c, ...c.all()]) }
}
const g = globalThis as Record<string, unknown>
g.document = { createElement: () => new El(), hidden: false, addEventListener() {} }
g.window = { desktop: { getServerConnection: async () => ({ url: 'http://127.0.0.1:4000', token: 't' }) } }

const opened: FakeRfb[] = []
class FakeRfb {
  screen = new El(); open = true; handlers: Record<string, () => void> = {}
  qualityLevel = 6; scaleViewport = true; viewOnly = true; focusOnClick = false; clipViewport = false; showDotCursor = false; compressionLevel = 0
  constructor(public target: El) { this.screen.className = 'canvas'; target.appendChild(this.screen); opened.push(this) }
  addEventListener(k: string, f: () => void) { this.handlers[k] = f }
  disconnect() { if (!this.open) return; this.open = false; this.screen.remove(); this.handlers.disconnect?.() }
}

const { attachScreen, openScreens, retryScreen, rfbLoader } = await import('../renderer/src/lib/screenLink')
rfbLoader.load = async () => FakeRfb as never
const tick = () => new Promise((r) => setTimeout(r, 5))
const claim = (el: El) => ({ el: el as unknown as HTMLElement, size: 'panel' as const, viewOnly: true, fit: true, onStatus() {}, onSnap() {}, onControlLost() {} })
const screensIn = (el: El) => el.all().filter((e) => e.className === 'canvas').length

test('screen viewer: remounting the Computer tab many times keeps one connection and one screen', async () => {
  opened.length = 0
  const slot = new El()
  for (let i = 0; i < 5; i++) {
    const off = attachScreen('bot1', claim(slot))
    await tick()
    off()
  }
  const off = attachScreen('bot1', claim(slot))
  await tick()
  assert.equal(opened.filter((r) => r.open).length, 1)
  assert.equal(openScreens(), 1)
  assert.equal(slot.children.length, 1, 'one screen host in the view')
  assert.equal(screensIn(slot), 1)
  off()
  assert.equal(opened.filter((r) => r.open).length, 0)
  assert.equal(slot.children.length, 0)
})

test('screen viewer: leaving while the socket is still opening, then coming back, opens one screen', async () => {
  opened.length = 0
  const slot = new El()
  attachScreen('bot2', claim(slot))() // detached before the loader resolved
  const off = attachScreen('bot2', claim(slot))
  await tick()
  assert.equal(opened.filter((r) => r.open).length, 1)
  assert.equal(screensIn(slot), 1)
  off()
})

test('screen viewer: Retry while a connect is in flight does not open a second socket', async () => {
  opened.length = 0
  const slot = new El()
  const off = attachScreen('bot3', claim(slot))
  retryScreen('bot3')
  retryScreen('bot3')
  await tick()
  assert.equal(opened.filter((r) => r.open).length, 1)
  assert.equal(screensIn(slot), 1)
  off()
})

test('screen viewer: asks the VNC server for quality 9 and light compression', async () => {
  opened.length = 0
  const slot = new El()
  const off = attachScreen('botq', claim(slot))
  await tick()
  opened[0]!.handlers.connect?.()
  assert.equal(opened[0]!.qualityLevel, 9)
  assert.equal(opened[0]!.compressionLevel, 2)
  off()
})
