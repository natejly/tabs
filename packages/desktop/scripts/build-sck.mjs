// Compiles native/sck/main.swift -> resources/native/boathouse-sck (darwin only; skips with a warning without swiftc).
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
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
const out = join(root, 'resources/native/boathouse-sck')
mkdirSync(dirname(out), { recursive: true })
execFileSync('swiftc', ['-O', '-swift-version', '5', join(root, 'native/sck/main.swift'), '-o', out], { stdio: 'inherit' })
