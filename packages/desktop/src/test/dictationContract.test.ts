// Source-scan contract for Dictate anywhere: nothing the model or the renderer can reach may insert text into another app.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const desktop = join(import.meta.dirname, '../..')
const server = join(desktop, '../server/src')
const read = (...p: string[]) => readFileSync(join(desktop, ...p), 'utf8')
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const f = join(dir, n)
    return statSync(f).isDirectory() ? (n === 'node_modules' ? [] : walk(f)) : /\.(ts|tsx|js|mjs)$/.test(n) ? [f] : []
  })
}
const swift = (s: string) => s.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')

test('neither the server nor the renderer can reach the inserter', () => {
  const bad = [...walk(server), ...walk(join(desktop, 'src/renderer'))].filter((f) => /boathouse-act|dictationPlugin|dictationLogic/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(bad, [])
})

test('no server tool offers dictation or pasting into other apps', () => {
  const bad = walk(server).filter((f) => !/\.test\./.test(f) && /name:\s*['"`][^'"`]*(dictat|paste)[^'"`]*['"`]/i.test(readFileSync(f, 'utf8')))
  assert.deepEqual(bad, [])
})

test('preload exposes exactly three dictation methods, and the plugin registers exactly those channels', () => {
  const block = /\n  dictation: \{([\s\S]*?)\n  \},/.exec(read('src/preload/index.ts'))?.[1] ?? ''
  assert.deepEqual([...block.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]), ['getSettings', 'setSettings', 'openAccessibility'])
  const plugin = read('src/main/dictationPlugin.ts')
  assert.deepEqual([...plugin.matchAll(/h\('([^']+)'/g)].map((m) => m[1]), ['dictation:getSettings', 'dictation:setSettings', 'dictation:openAccessibility'])
  assert.ok(plugin.includes("const CHANNELS = ['dictation:getSettings', 'dictation:setSettings', 'dictation:openAccessibility']"))
  assert.ok(!/ipcMain\.(on|handle)\(/.test(plugin))
})

test('the dictation main files never send to the renderer or log text', () => {
  for (const f of ['src/main/dictationPlugin.ts', 'src/main/dictationLogic.ts']) {
    const src = read(f)
    assert.ok(!/webContents\.send|getWindow/.test(src), f)
    for (const l of src.split('\n').filter((x) => x.includes('console.'))) assert.ok(!/text|transcript|parts|final/i.test(l), l)
  }
})

test('act helper: closed op set, Cmd+V only, newlines stripped', () => {
  const src = swift(read('native/act/main.swift'))
  for (const banned of ['Process(', 'NSAppleScript', 'osascript', '/bin/', 'NSTask', 'system(', 'posix_spawn']) assert.ok(!src.includes(banned), banned)
  assert.deepEqual([...src.matchAll(/virtualKey:\s*(\w+)/g)].map((m) => m[1]), ['V_KEY'])
  assert.ok(/let V_KEY: CGKeyCode = 9\b/.test(src))
  assert.ok(!/\b36\b|kVK_Return|kVK_ANSI_KeypadEnter|keyDown: *true\)\s*\/\/ *return/i.test(src))
  assert.ok(src.includes('.maskCommand') && !/maskShift|maskAlternate|maskControl/.test(src))
  assert.ok(src.includes('0x2028') && src.includes('0x2029') && src.includes('.control'))
  // Dictate anywhere ops, the instant-command read ops, and the window-position cases; open/window/media are the validated group below.
  assert.deepEqual([...src.matchAll(/case "(\w+)":/g)].map((m) => m[1]), ['left', 'right', 'top', 'bottom', 'center', 'maximize', 'capture', 'copy', 'paste', 'trusted', 'apps'])
  assert.ok(src.includes('case "open", "window", "media":'))
  assert.ok(src.includes('IsSecureEventInputEnabled') && src.includes('kAXSecureTextFieldSubrole') && src.includes('org.nspasteboard.TransientType'))
})

test('halt reaches server-side stops, sleep cannot unlock, act closes gracefully', () => {
  const p = read('src/main/dictationPlugin.ts')
  assert.ok(p.includes('state.halted ||'))
  assert.ok(!/['"]resume['"]/.test(p.replace(/\/\/.*$/gm, '')))
  assert.ok(p.includes('stopGraceful(c)') && p.includes("c.kill('SIGKILL')") && !p.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '').includes('SIGTERM') && p.includes('.unref()'))
  assert.ok(p.includes("setEncoding('utf8')"))
})

test('Voice keeps refusing M from the renderer, and ptt stays listen-only', () => {
  const v = read('src/main/voicePlugin.ts')
  assert.ok(v.includes("kind !== 'S' && kind !== 'A' && kind !== 'C' && kind !== 'D'"))
  assert.ok(!v.includes("'M'"))
  assert.ok(read('native/ptt/main.swift').includes('.listenOnly'))
})

test('the mic mode of the speech helper is on-device only', () => {
  const src = swift(read('native/stt/main.swift'))
  assert.ok(src.includes('if mic || rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }'))
  assert.ok(src.includes('guard rec0.supportsOnDeviceRecognition else { emit(["t": "error", "message": "ondevice"])'))
})
