// pnpm server-release: the Tabs server without the app, for an Ubuntu 24.04 x64 server. Makes a folder with three files:
//   tabs-server-<version>-linux-x64.tar.gz   the server, the daemon, the host commands and their own Node: needs nothing installed
//   manifest.json                            version, build time, commit, the data it can read, and the archive's SHA-256
//   manifest.json.sig                        the manifest signed with `ssh-keygen -Y sign`, which a fresh Ubuntu can check
// The archive also carries packaging/hosted/ (the setup of such a server) when the repo has it. The key, and what to do for each release: docs/shipping.md.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keepFile } from './bundle-clean.mjs'
import { sha256, verifySha } from './local-bins.mjs'
import { appVersion, bundle, root, run, stageServer, target } from './stage-server.mjs'

const HELP = `pnpm server-release --key <signing key> [--out <folder>]    build a release in <folder>/tabs-server-<version> and sign it (default folder: release)
pnpm server-release sign <release folder> --key <signing key>    sign it again, for example when a hardware key was not touched in time
pnpm server-release check <release folder> --key <public key>    is this what that key signed?`
/** Who signs, and what for (ssh-keygen's namespace): a signature the same key made for something else does not count. The server's setup script looks for the same name. */
const NAME = 'tabs-release'
/** The version in .nvmrc. The hash is the one for linux-x64.tar.xz in https://nodejs.org/dist/v<version>/SHASUMS256.txt. */
export const NODE = { version: '22.23.5', sha256: 'cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8' }

const json = (v) => `${JSON.stringify(v, null, 2)}\n`

/** The manifest `bytes` of the release in `dir`. Throws unless the archive there is the one it names. */
function parseManifest(dir, bytes) {
  const m = JSON.parse(bytes)
  if (sha256(join(dir, m.archive.name)) !== m.archive.sha256) throw new Error(`${m.archive.name} is not the archive the manifest in ${dir} describes.`)
  return m
}

/** Signs the manifest in `dir`, if it describes the archive there. `key` is a private key, or the public half of one that ssh-agent holds. */
export function sign(dir, key) {
  const file = join(dir, 'manifest.json')
  parseManifest(dir, readFileSync(file))
  rmSync(`${file}.sig`, { force: true }) // or ssh-keygen asks before it writes over it
  try { execFileSync('ssh-keygen', ['-Y', 'sign', '-f', key, '-n', NAME, file], { stdio: 'inherit' }) } catch { throw new Error(`${dir} is not signed. Try again: pnpm server-release sign ${dir} --key ${key}`) }
}

/** The manifest of the release in `dir`. Throws unless the public key `pub` signed it and the archive is the one it names. */
export function check(dir, pub) {
  const manifest = readFileSync(join(dir, 'manifest.json'))
  const tmp = mkdtempSync(join(tmpdir(), 'tabs-signers-'))
  try {
    writeFileSync(join(tmp, 'signers'), `${NAME} namespaces="${NAME}" ${readFileSync(pub, 'utf8').trim().split(/\s+/).slice(0, 2).join(' ')}\n`)
    const r = spawnSync('ssh-keygen', ['-Y', 'verify', '-f', join(tmp, 'signers'), '-I', NAME, '-n', NAME, '-s', join(dir, 'manifest.json.sig')], { input: manifest })
    if (r.error) throw r.error
    if (r.status !== 0) throw new Error(`The manifest in ${dir} was changed, or was not signed with ${pub}.`)
  } finally { rmSync(tmp, { recursive: true, force: true }) }
  return parseManifest(dir, manifest)
}

/** Host command -> source: `tabs-server <name>` runs host/<name>.mjs. */
export function hostCommands(repo = root) {
  const dir = 'packages/server/src/plugins/hosted/commands'
  const files = existsSync(join(repo, dir)) ? readdirSync(join(repo, dir)).filter((f) => /^[a-z-]+\.ts$/.test(f)) : []
  return { pair: 'scripts/pair.ts', ...Object.fromEntries(files.map((f) => [basename(f, '.ts'), `${dir}/${f}`])) }
}

// The newest each library offers on Ubuntu 24.04.
const UBUNTU = { GLIBC: '2.39', GLIBCXX: '3.4.33', CXXABI: '1.3.15' }
/** What a compiled module asks for that Ubuntu 24.04 does not have. One compiled on a newer system can, and then does not load there. */
export const tooNew = (binary) => [...new Set([...binary.toString('latin1').matchAll(/\b(GLIBC|GLIBCXX|CXXABI)_(\d+(?:\.\d+)+)/g)]
  .filter(([, lib, v]) => v.localeCompare(UBUNTU[lib], 'en', { numeric: true }) > 0).map(([symbol]) => symbol))]

async function addNode(dir) {
  const name = `node-v${NODE.version}-linux-x64.tar.xz`
  const cached = resolve(process.env.BOATHOUSE_BINS_CACHE || resolve(homedir(), '.cache/boathouse-bins'), name)
  if (!existsSync(cached) || sha256(cached) !== NODE.sha256) {
    const r = await fetch(`https://nodejs.org/dist/v${NODE.version}/${name}`)
    if (!r.ok) throw new Error(`nodejs.org answered ${r.status} for ${name}`)
    mkdirSync(dirname(cached), { recursive: true })
    const part = `${cached}.${process.pid}`
    try { writeFileSync(part, Buffer.from(await r.arrayBuffer())); verifySha(part, NODE.sha256); renameSync(part, cached) } finally { rmSync(part, { force: true }) }
  }
  mkdirSync(dir)
  run('tar', ['-xJf', cached, '-C', dir, '--strip-components=1', '--exclude=*/include', '--exclude=*/share'])
}

/** npm installs by version. What it got must be what pnpm-lock.yaml holds, or the signature would cover code nobody chose. */
export function checkPackages(server) {
  const lock = readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8')
  for (const f of ['node_modules/node-addon-api', 'node_modules/node-pty/node_modules']) rmSync(join(server, f), { recursive: true, force: true }) // headers for compiling, in whatever version is newest
  const { packages } = JSON.parse(readFileSync(join(server, 'node_modules/.package-lock.json'), 'utf8'))
  for (const [name, p] of Object.entries(packages)) if (existsSync(join(server, name)) && !lock.includes(p.integrity)) throw new Error(`${name} ${p.version} is not the package in pnpm-lock.yaml.`)
}

/** The newest data this release can read: the database's schema version, and `dataVersion` of each plugin that declares one (the others count as 1). Asked of the release itself, so it also shows that its Node loads the bundles and SQLite. */
async function dataVersions(dir, work) {
  const src = join(work, 'data-versions.ts'), out = join(dir, 'server/data-versions.mjs')
  writeFileSync(src, `import { MIGRATIONS } from ${JSON.stringify(resolve(root, 'packages/server/src/db.ts'))}
import { BUILTIN } from ${JSON.stringify(resolve(root, 'packages/server/src/plugins/builtin.ts'))}
const plugins = Object.fromEntries(BUILTIN.filter((p) => p.dataVersion).map((p) => [p.id, p.dataVersion]))
process.stdout.write(JSON.stringify({ database: MIGRATIONS.length, plugins }), () => process.exit(0))\n`)
  await bundle({ 'data-versions': src }, dirname(out))
  try { return JSON.parse(execFileSync(join(dir, 'node/bin/node'), [out], { cwd: work, env: { HOME: work, PATH: work, BOATHOUSE_DATA_ROOT: join(work, 'data'), BOATHOUSE_RESOURCES: dir }, encoding: 'utf8' })) } finally { rmSync(out) }
}

const freePort = () => new Promise((done, fail) => { const s = createServer().once('error', fail).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })

/** Starts the unpacked release in `dir` the way a new server does: no other Node on the path, an empty data folder in `home`, and the fake model. Fails unless it says it is release `m`; stops it after `use(env)`. */
export async function withServer(dir, home, m, use) {
  mkdirSync(home)
  const port = await freePort(), log = join(home, 'log')
  const fd = openSync(log, 'w')
  const env = { HOME: home, PATH: home, PORT: String(port), BOATHOUSE_DATA_ROOT: join(home, 'data'), BOATHOUSE_RESOURCES: dir, BOATHOUSE_FAKE_PROVIDER: '1' }
  const child = spawn(join(dir, 'node/bin/node'), [join(dir, 'server/server.mjs')], { cwd: home, stdio: ['ignore', fd, fd], env })
  const ended = new Promise((done) => child.once('close', done))
  try {
    let health
    for (const until = Date.now() + 60_000; !health && Date.now() < until && child.exitCode === null; await new Promise((r) => setTimeout(r, 200)))
      try { health = await (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2_000) })).json() } catch { /* not up yet */ }
    if (health?.version !== m.version || health.commit !== m.commit) throw new Error(`The release does not start: ${health ? `/health says ${JSON.stringify(health)}` : 'no answer from /health'}.\n${readFileSync(log, 'utf8').slice(-2000)}`)
    await use?.(env)
  } finally {
    child.kill('SIGTERM')
    const hard = setTimeout(() => child.kill('SIGKILL'), 10_000)
    await ended
    clearTimeout(hard)
  }
}

/** Unpacks the archive and starts it once. Outside the checkout, where Node would find packages the release lacks, and as deep as on a server: the server also reads a .env three and four folders above its own. */
export async function tryOut(archive, m) {
  const tmp = mkdtempSync(join(tmpdir(), 'tabs-try-')), dir = join(tmp, 'opt/tabs/releases/new')
  try {
    mkdirSync(dir, { recursive: true })
    run('tar', ['-xzf', archive, '-C', dir])
    await withServer(dir, join(tmp, 'home'), m)
  } finally { rmSync(tmp, { recursive: true, force: true }) }
}

/** Builds an unsigned release in <into>/tabs-server-<version> and returns that folder. */
export async function build(into, now = new Date()) {
  if (target !== 'linux-x64') throw new Error('A server release is built on Linux x64: it carries a module that this computer compiled.')
  // Its own version for every build: the app's version changes rarely, and a server keeps each release in a folder named after it.
  const version = `${appVersion()}+${now.toISOString().replace(/\D/g, '').slice(0, 14)}`
  const out = resolve(into, `tabs-server-${version}`), work = `${out}.partial`, dir = join(work, 'release')
  mkdirSync(dir, { recursive: true })
  try {
    const { commit } = await stageServer(dir, version)
    checkPackages(join(dir, 'server'))
    const newer = tooNew(readFileSync(join(dir, 'server/node_modules/node-pty/build/Release/pty.node')))
    if (newer.length) throw new Error(`node-pty was compiled for a newer system than Ubuntu 24.04 (it asks for ${newer.join(', ')}). Build the release on Ubuntu 24.04.`)
    await bundle({ cli: 'packages/daemon/src/cli.ts' }, join(dir, 'daemon')) // pairs the account that coding sessions run under
    symlinkSync('daemon.mjs', join(dir, 'daemon/main.mjs')) // the name cli.mjs starts it by (daemonCommand)
    await bundle(hostCommands(), join(dir, 'host'))
    const startCheck = 'packages/server/src/check.ts'
    if (existsSync(resolve(root, startCheck))) await bundle({ check: startCheck }, join(dir, 'server'))
    for (const d of ['daemon', 'host']) symlinkSync('../server/node_modules', join(dir, d, 'node_modules')) // the native modules stay outside a bundle
    run(process.execPath, ['scripts/build-canvas-kit.mjs'], { cwd: resolve(root, 'packages/desktop') })
    cpSync(resolve(root, 'packages/desktop/out/canvas-kit/runtime.js'), join(dir, 'canvas-kit/runtime.js'))
    const setup = resolve(root, 'packaging/hosted')
    if (existsSync(setup)) cpSync(setup, join(dir, 'hosted'), { recursive: true, filter: keepFile })
    await addNode(join(dir, 'node'))

    const about = { version, buildTime: now.toISOString(), commit, node: NODE.version, data: await dataVersions(dir, work) }
    writeFileSync(join(dir, 'manifest.json'), json(about)) // stays with the installed release; its archive's hash can only be in the one beside the archive
    const files = join(work, 'files'), name = `tabs-server-${version}-linux-x64.tar.gz`, archive = join(files, name)
    mkdirSync(files)
    // Whoever builds it, and with whatever umask: owned by root, readable by all, writable by the owner alone.
    run('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '--mode=u+w,go+rX,go-w', `--mtime=@${Math.floor(now / 1000)}`, '-czf', archive, '-C', dir, ...readdirSync(dir).sort()])
    writeFileSync(join(files, 'manifest.json'), json({ ...about, archive: { name, sha256: sha256(archive) } }))
    await tryOut(archive, about)
    renameSync(files, out)
    return out
  } finally { rmSync(work, { recursive: true, force: true }) }
}

async function main(argv) {
  const words = [], opts = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') continue // pnpm passes it through
    if (argv[i] === '--key' || argv[i] === '--out') opts[argv[i].slice(2)] = argv[++i]
    else words.push(argv[i])
  }
  const [command, folder] = words
  if (!opts.key || !(command ? words.length === 2 && ['sign', 'check'].includes(command) && !opts.out : true)) { console.error(HELP); process.exit(2) }
  const key = resolve(opts.key)
  if (!existsSync(key)) throw new Error(`There is no key at ${key}. docs/shipping.md says how to make one.`)
  if (command === 'check') { const m = check(resolve(folder), key); return console.log(`Good: Tabs server ${m.version}, built ${m.buildTime} from ${m.commit}.`) }
  if (!command && execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()) throw new Error('This checkout has changes that are not committed. The signed manifest names a commit, so build from a clean checkout.')
  const dir = command ? resolve(folder) : await build(resolve(opts.out ?? resolve(root, 'release')))
  sign(dir, key)
  const pub = key.endsWith('.pub') ? key : `${key}.pub`
  if (existsSync(pub)) { check(dir, pub); run('ssh-keygen', ['-lf', pub]) }
  console.log(`Signed: ${dir}`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(`server-release: ${e.message}`); process.exit(1) })
