// Renders every native/notch/fixtures/*.json to PNG with the helper's offscreen mode (no panel, nothing on screen).
// Usage: pnpm --filter @boathouse/desktop notch:preview [outDir]   (default: native/notch/.preview)
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform !== 'darwin') { console.log('[notch-preview] macOS only'); process.exit(0) }
const pkg = join(root, 'native/notch')
const out = resolve(process.argv[2] ?? join(pkg, '.preview'))
execFileSync('swift', ['build', '-c', 'release', '--package-path', pkg], { stdio: 'inherit' })
const bin = join(execFileSync('swift', ['build', '-c', 'release', '--package-path', pkg, '--show-bin-path'], { encoding: 'utf8' }).trim(), 'boathouse-notch')
for (const f of readdirSync(join(pkg, 'fixtures')).filter((n) => n.endsWith('.json')).sort()) {
  execFileSync(bin, ['--render', join(pkg, 'fixtures', f), '--out', out], { stdio: 'inherit' })
}
