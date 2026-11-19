// Compiles native/notch (SwiftPM + DynamicNotchKit) -> resources/native/boathouse-notch.
// Skips when swift is missing so unit tests still run. Codesigns only when CSC_NAME is set.
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform !== 'darwin') process.exit(0)
try {
  execFileSync('swift', ['--version'], { stdio: 'ignore' })
} catch {
  console.warn('[build-notch] swift not found; skipping the notch helper')
  process.exit(0)
}
const pkg = join(root, 'native/notch')
execFileSync('swift', ['build', '-c', 'release', '--package-path', pkg], { stdio: 'inherit' })
const binDir = execFileSync('swift', ['build', '-c', 'release', '--package-path', pkg, '--show-bin-path'], { encoding: 'utf8' }).trim()
const destDir = join(root, 'resources/native')
mkdirSync(destDir, { recursive: true })
const dest = join(destDir, 'boathouse-notch')
copyFileSync(join(binDir, 'boathouse-notch'), dest)
chmodSync(dest, 0o755)
const id = process.env.CSC_NAME
if (!id) {
  console.log('[build-notch] no CSC_NAME; leaving the helper unsigned')
  process.exit(0)
}
execFileSync('codesign', ['--force', '--sign', id, '--options', 'runtime', dest], { stdio: 'inherit' })
