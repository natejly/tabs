// Produces arm64 macOS whisper-cli, whisper-server, llama-server (+ llama dylibs) into --out (default .stage/bin).
// Cache: $TABS_BINS_CACHE (default ~/.cache/boathouse-bins). Usage: node scripts/local-bins.mjs [--out dir] [--check]
import './legacy-env.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'

const LLAMA = {
  tag: 'b11889',
  asset: 'llama-b11889-bin-macos-arm64.tar.gz',
  sha256: '4a3aa4a1e6425d6e0709dc3752943f5e58f4fde6ccb9cebdf0f5de8d1d694f57',
}
const WHISPER = { tag: 'v1.9.5', commit: 'd1be6fde11ac6e0407606b4e42fe72d34add8037' } // commit the annotated tag points at
const BINS = ['whisper-cli', 'whisper-server', 'llama-server']

export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
export function verifySha(file, want) {
  const got = sha256(file)
  if (got !== want) throw new Error(`sha256 mismatch for ${file}: got ${got}, want ${want}`)
}
// Install names a shipped binary may reference: system libs, or @rpath/@loader_path/@executable_path siblings.
export const badDeps = (otoolOut) =>
  otoolOut.split('\n').slice(1).map((l) => l.trim().split(' (')[0]).filter(Boolean)
    .filter((p) => !/^(\/usr\/lib\/|\/System\/Library\/|@rpath\/|@loader_path\/|@executable_path\/)/.test(p))
export const rpathsOf = (loadCmds) => [...loadCmds.matchAll(/LC_RPATH[\s\S]*?path (\S+) \(offset/g)].map((m) => m[1])

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts })
const log = (...a) => console.error('[local-bins]', ...a)
const deps = (f) => sh('otool', ['-L', f])
const rpathDeps = (f) => deps(f).split('\n').slice(1).map((l) => l.trim().split(' (')[0]).filter((p) => p.startsWith('@rpath/')).map((p) => p.slice(7))

function args() {
  const a = process.argv.slice(2)
  const i = a.indexOf('--out')
  return {
    out: resolve(i >= 0 ? a[i + 1] : resolve(import.meta.dirname, '../.stage/bin')),
    check: a.includes('--check'),
    cache: resolve(process.env.TABS_BINS_CACHE || resolve(homedir(), '.cache/boathouse-bins')),
  }
}

function lint(f) {
  const bad = badDeps(deps(f))
  const badRp = rpathsOf(sh('otool', ['-l', f])).filter((p) => !/^@(loader|executable)_path/.test(p))
  if (bad.length || badRp.length) throw new Error(`${f}: non-portable references ${[...bad, ...badRp].join(', ')}`)
}

function buildLlama(dir) {
  const work = mkdtempSync(resolve(dir, '.dl-'))
  try {
    const tgz = resolve(work, LLAMA.asset)
    sh('curl', ['-fsSL', '-o', tgz, `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA.tag}/${LLAMA.asset}`])
    verifySha(tgz, LLAMA.sha256)
    sh('tar', ['xzf', tgz, '-C', work])
    const src = resolve(work, `llama-${LLAMA.tag}`)
    const dst = resolve(dir, 'out')
    rmSync(dst, { recursive: true, force: true })
    mkdirSync(dst, { recursive: true })
    // closure of @rpath deps; copy dereferenced under the name the loader asks for (symlink chain collapses to one file)
    const todo = ['llama-server']
    const seen = new Set()
    while (todo.length) {
      const n = todo.pop()
      if (seen.has(n)) continue
      seen.add(n)
      cpSync(realpathSync(resolve(src, n)), resolve(dst, n), { dereference: true })
      todo.push(...rpathDeps(resolve(dst, n)))
    }
    for (const n of seen) {
      const f = resolve(dst, n)
      const rps = rpathsOf(sh('otool', ['-l', f]))
      for (const r of rps) if (!/^@(loader|executable)_path/.test(r)) sh('install_name_tool', ['-delete_rpath', r, f])
      if (!rps.some((r) => r.startsWith('@loader_path'))) sh('install_name_tool', ['-add_rpath', '@loader_path', f])
      sh('codesign', ['--force', '--sign', '-', f], { stdio: 'ignore' })
      lint(f)
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function buildWhisper(dir) {
  if (spawnSync('cmake', ['--version'], { stdio: 'ignore' }).status !== 0)
    throw new Error('cmake not found: install it (brew install cmake) and re-run')
  const srcDir = resolve(dir, 'src')
  if (!existsSync(srcDir)) sh('git', ['clone', '-q', '--depth', '1', '--branch', WHISPER.tag, 'https://github.com/ggml-org/whisper.cpp', srcDir])
  const head = sh('git', ['-C', srcDir, 'rev-parse', 'HEAD']).trim()
  if (head !== WHISPER.commit) throw new Error(`whisper.cpp ${WHISPER.tag} resolved to ${head}, expected ${WHISPER.commit}`)
  const bd = resolve(dir, 'build')
  const q = { stdio: ['ignore', 2, 2] }
  sh('cmake', ['-S', srcDir, '-B', bd, '-DCMAKE_BUILD_TYPE=Release', '-DGGML_METAL=ON', '-DGGML_METAL_EMBED_LIBRARY=ON', '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_EXAMPLES=ON', '-DCMAKE_OSX_ARCHITECTURES=arm64'], q)
  sh('cmake', ['--build', bd, '--config', 'Release', '-j', '--target', 'whisper-cli', 'whisper-server'], q)
  const dst = resolve(dir, 'out')
  rmSync(dst, { recursive: true, force: true })
  mkdirSync(dst, { recursive: true })
  for (const n of ['whisper-cli', 'whisper-server']) {
    const f = resolve(dst, n)
    cpSync(resolve(bd, 'bin', n), f)
    sh('codesign', ['--force', '--sign', '-', f], { stdio: 'ignore' })
    lint(f)
  }
}

// A cache entry is valid when its manifest matches the pins and every listed file still hashes the same.
function cached(dir, pin) {
  try {
    const m = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'))
    return JSON.stringify(m.pin) === JSON.stringify(pin) && Object.entries(m.files).every(([n, h]) => sha256(resolve(dir, 'out', n)) === h)
  } catch { return false }
}
function ensure(dir, pin, build) {
  if (cached(dir, pin)) return log('cache hit', basename(dir))
  mkdirSync(dir, { recursive: true })
  rmSync(resolve(dir, 'manifest.json'), { force: true })
  build(dir)
  const files = Object.fromEntries(readdirSync(resolve(dir, 'out')).map((n) => [n, sha256(resolve(dir, 'out', n))]))
  writeFileSync(resolve(dir, 'manifest.json'), JSON.stringify({ pin, files }, null, 1))
}

function smoke(out) {
  const cases = [['whisper-cli', '--help'], ['whisper-server', '--help'], ['llama-server', '--version']]
  for (const [n, a] of cases) {
    const f = resolve(out, n)
    if (!existsSync(f)) throw new Error(`missing ${f}`)
    const r = spawnSync(f, [a], { encoding: 'utf8', cwd: '/', timeout: 30000 })
    if (r.status !== 0) throw new Error(`${n} ${a} exited ${r.status}\n${r.stderr}`)
    lint(f)
  }
  for (const n of readdirSync(out).filter((n) => n.endsWith('.dylib'))) lint(resolve(out, n))
}

function main() {
  const { out, check, cache } = args()
  if (!check) {
    ensure(resolve(cache, `llama-${LLAMA.tag}`), LLAMA, buildLlama)
    ensure(resolve(cache, `whisper-${WHISPER.tag}`), WHISPER, buildWhisper)
    mkdirSync(out, { recursive: true })
    for (const d of [`llama-${LLAMA.tag}`, `whisper-${WHISPER.tag}`]) cpSync(resolve(cache, d, 'out'), out, { recursive: true, dereference: true })
  }
  smoke(out)
  console.log('name'.padEnd(32), 'size'.padStart(10), 'sha256')
  for (const n of readdirSync(out).sort()) {
    const f = resolve(out, n)
    if (statSync(f).isFile() && (BINS.includes(n) || n.endsWith('.dylib'))) console.log(n.padEnd(32), String(statSync(f).size).padStart(10), sha256(f))
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try { main() } catch (e) { console.error(`local-bins: ${e.message}`); process.exit(1) }
}
