// postinstall: make native modules load under the ACTIVE Node. Never fails the install; prints the manual fix instead.
import './legacy-env.mjs'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const isAbiMismatch = (stderr) => /NODE_MODULE_VERSION|ERR_DLOPEN_FAILED/.test(stderr || '')
// nvmrc is "22.23.5" or "v22"; only the major must match (package engines is the strict range).
export const nodeMatches = (version, nvmrc) => String(version).replace(/^v/, '').split('.')[0] === String(nvmrc).trim().replace(/^v/, '').split('.')[0]

const root = resolve(fileURLToPath(import.meta.url), '../..')
const warn = (m) => console.warn(`\n[ensure-native] WARNING: ${m}\n`)
const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, TABS_SKIP_POSTINSTALL: '1' } })

function main() {
  if (process.env.TABS_SKIP_POSTINSTALL === '1') return
  const nvmrc = resolve(root, '.nvmrc')
  if (existsSync(nvmrc) && !nodeMatches(process.version, readFileSync(nvmrc, 'utf8')))
    warn(`Node ${process.version} != .nvmrc (${readFileSync(nvmrc, 'utf8').trim()}). Run \`nvm use\`; native modules are built per Node ABI.`)

  const server = resolve(root, 'packages/server')
  if (existsSync(resolve(server, 'node_modules/better-sqlite3'))) {
    const probe = () => run(process.execPath, ['-e', "require('better-sqlite3')(':memory:').close()"], server)
    let r = probe()
    if (r.status !== 0 && isAbiMismatch(r.stderr)) {
      console.log('[ensure-native] better-sqlite3 was built for another Node; rebuilding')
      run('pnpm', ['--filter', '@tabs/server', 'rebuild', 'better-sqlite3'], root)
      r = probe()
    }
    if (r.status !== 0) warn(`better-sqlite3 does not load under ${process.version}. Fix: pnpm --filter @tabs/server rebuild better-sqlite3 (use the Node that runs the server).`)
  }

  const electron = resolve(root, 'packages/desktop/node_modules/electron')
  if (existsSync(electron) && !existsSync(resolve(electron, 'path.txt'))) {
    console.log('[ensure-native] electron binary missing; downloading')
    run(process.execPath, ['install.js'], electron)
    if (!existsSync(resolve(electron, 'path.txt'))) warn('electron binary is not installed. Fix: cd packages/desktop/node_modules/electron && node install.js')
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { main() } catch (e) { warn(`postinstall check failed (${e.message}); install continues.`) }
}
