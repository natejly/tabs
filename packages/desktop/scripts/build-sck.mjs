// Compiles native/sck/main.swift -> resources/native/boathouse-sck (darwin only; skips with a warning without swiftc).
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform !== 'darwin') process.exit(0)
try {
  execFileSync('swiftc', ['--version'], { stdio: 'ignore' })
} catch {
  console.warn('[build-sck] swiftc not found; skipping system-audio helper (it will be compiled on first use if swiftc appears)')
  process.exit(0)
}
const dest = join(root, 'resources/native')
mkdirSync(dest, { recursive: true })
const compile = (name, bin) => {
  execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native', name, 'main.swift'), '-o', join(dest, bin)], { stdio: 'inherit' })
}
compile('sck', 'boathouse-sck')
compile('ptt', 'boathouse-ptt')
compile('render', 'boathouse-render')
const wakeMac = join(dest, 'boathouse-wake.app/Contents/MacOS')
mkdirSync(wakeMac, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/wake/main.swift'), '-o', join(wakeMac, 'boathouse-wake')], { stdio: 'inherit' })
cpSync(join(root, 'native/wake/Info.plist'), join(dest, 'boathouse-wake.app/Contents/Info.plist'))
const sttMac = join(dest, 'boathouse-stt.app/Contents/MacOS')
mkdirSync(sttMac, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/stt/main.swift'), '-o', join(sttMac, 'boathouse-stt')], { stdio: 'inherit' })
cpSync(join(root, 'native/stt/Info.plist'), join(dest, 'boathouse-stt.app/Contents/Info.plist'))
const actMac = join(dest, 'boathouse-act.app/Contents/MacOS')
mkdirSync(actMac, { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/act/main.swift'), '-o', join(actMac, 'boathouse-act')], { stdio: 'inherit' })
cpSync(join(root, 'native/act/Info.plist'), join(dest, 'boathouse-act.app/Contents/Info.plist'))
