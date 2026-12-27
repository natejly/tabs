// The checks of .github/workflows/release.yml. `version` and `build` are the same in a practice run and in a real release; `guard` is for a real one. None of them uploads or changes anything.
//   node scripts/release-check.mjs guard                   may this branch and commit be released? (asks GitHub with gh)
//   node scripts/release-check.mjs version <stable|beta>   does the app version fit the channel? prints version=<v>
//   node scripts/release-check.mjs build                   is what `pnpm package` made complete, and does the update feed describe it?
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { PROGRAMS } from './native-helpers.mjs'

const root = resolve(import.meta.dirname, '..')
/** The feed of both channels: electron-builder writes no other name for the GitHub provider, and the app asks for no other. */
export const FEED = 'latest-mac.yml'
export const BRANCHES = ['main', 'build']

/** Why this must not be released, or undefined. `runs`: the CI runs (ci.yml) GitHub has for a push of this very commit. */
export function refuseCommit({ ref, runs }) {
  if (!BRANCHES.some((b) => ref === `refs/heads/${b}`)) return `releases are made from ${BRANCHES.join(' or ')} only, not from ${ref || 'an unknown branch'}`
  const again = 'Re-run CI for this commit on GitHub, then try again'
  const done = runs.filter((r) => !(r.status === 'completed' && r.conclusion === 'cancelled')) // a newer push cancels the run of the one before it
  if (!done.length) return `CI has not finished for this commit${runs.length ? ' (its run was cancelled)' : ''}. ${again}.`
  if (done.some((r) => r.status !== 'completed')) return 'CI is still running for this commit. Wait until it has passed.'
  if (done.some((r) => r.conclusion !== 'success')) return `CI did not pass for this commit. ${again}.`
  return undefined
}

/** Why this version cannot go out on this channel, or undefined. */
export function refuseVersion(version, channel) {
  if (channel !== 'stable' && channel !== 'beta') return `unknown channel "${channel}"`
  const beta = /^\d+\.\d+\.\d+-beta\.\d+$/.test(version)
  if (channel === 'beta' && !beta) return `a beta needs a version that ends in -beta.N, got ${version}`
  if (channel === 'stable' && !/^\d+\.\d+\.\d+$/.test(version)) return `a stable release cannot have a prerelease version, got ${version}`
  return undefined
}

const hash = (file, alg, enc) => createHash(alg).update(readFileSync(file)).digest(enc)
/** The feed as the app's updater reads it: electron-updater's own parser. */
function readFeed(text) {
  const updater = createRequire(createRequire(resolve(root, 'packages/desktop/package.json')).resolve('electron-updater'))
  const { getFileList, parseUpdateInfo } = updater('./providers/Provider.js')
  const info = parseUpdateInfo(text, FEED, FEED)
  return { version: String(info?.version), files: getFileList(info ?? {}) }
}

/** What is wrong with the release folder `dir`, one line each. Empty = every file a release uploads is there and the app is complete. */
export function buildProblems(dir, version) {
  const out = []
  const res = resolve(dir, 'mac-arm64/Tabs.app/Contents/Resources')
  const file = (p) => { try { const s = statSync(p); return s.isFile() && s.size > 0 ? s : undefined } catch { return undefined } }
  for (const p of ['app.asar', 'server/server.mjs', 'daemon/daemon.mjs', 'tabs/tabs.mjs']) if (!file(resolve(res, p))) out.push(`the app has no ${p}`)
  for (const p of PROGRAMS) {
    const s = file(resolve(res, 'bin', p))
    if (!s) out.push(`the app has no bin/${p}`)
    else if (!(s.mode & 0o111)) out.push(`bin/${p} in the app cannot be run (not executable)`)
  }

  const names = existsSync(dir) ? readdirSync(dir) : []
  const one = (ext) => {
    const hits = names.filter((n) => n.endsWith(ext))
    if (hits.length !== 1) return void out.push(`expected one ${ext} file, found ${hits.length ? hits.join(', ') : 'none'}`)
    const n = hits[0]
    if (!n.includes(`-${version}-`)) out.push(`${n} is not named after version ${version}`)
    if (!/^[\w.-]+$/.test(n)) out.push(`${n}: GitHub renames an uploaded file with such a name, so the feed would not find it`)
    if (!file(resolve(dir, `${n}.blockmap`))) out.push(`${n}.blockmap is missing`)
    return n
  }
  const zip = one('.zip')
  one('.dmg')

  for (const n of names) if (/-mac\.yml$/.test(n) && n !== FEED) out.push(`${n} is a second update feed: only ${FEED} is uploaded and read`)
  if (!names.includes(FEED)) out.push(`${FEED} is missing: installed copies would find no update`)
  else {
    try {
      const feed = readFeed(readFileSync(resolve(dir, FEED), 'utf8'))
      if (feed.version !== version) out.push(`${FEED} says version ${feed.version}, not ${version}`)
      if (zip && !feed.files.some((f) => f.url === zip)) out.push(`${FEED} does not name ${zip}`)
      for (const f of feed.files) {
        const p = resolve(dir, f.url)
        if (!names.includes(f.url)) out.push(`${FEED} names ${f.url}, which was not built`)
        else if (hash(p, 'sha512', 'base64') !== f.sha512) out.push(`${FEED} has the wrong hash for ${f.url}`)
      }
    } catch (e) { out.push(`${FEED} cannot be read: ${e.message.split('\n')[0]}`) }
  }

  // packaging/install.sh downloads both
  if (!file(resolve(dir, 'tabs-cli.mjs'))) out.push('tabs-cli.mjs is missing')
  else if (!names.includes('tabs-cli.mjs.sha256')) out.push('tabs-cli.mjs.sha256 is missing')
  else if (readFileSync(resolve(dir, 'tabs-cli.mjs.sha256'), 'utf8').split(' ')[0] !== hash(resolve(dir, 'tabs-cli.mjs'), 'sha256', 'hex')) out.push('tabs-cli.mjs.sha256 does not match tabs-cli.mjs')
  return out
}

function main([cmd, channel]) {
  const version = JSON.parse(readFileSync(resolve(root, 'packages/desktop/package.json'), 'utf8')).version
  const stop = (why) => { if (why) throw new Error(why) }
  if (cmd === 'guard') {
    const { GITHUB_REF: ref, GITHUB_SHA: sha } = process.env
    stop(refuseCommit({ ref, runs: [{ status: 'completed', conclusion: 'success' }] })) // the branch first: it needs no network
    stop(refuseCommit({ ref, runs: JSON.parse(execFileSync('gh', ['run', 'list', '--workflow', 'ci.yml', '--commit', sha, '--event', 'push', '--limit', '20', '--json', 'status,conclusion'], { encoding: 'utf8', cwd: root })) }))
    console.log(`${ref} at ${sha}: CI passed`)
  } else if (cmd === 'version') {
    stop(refuseVersion(version, channel))
    console.log(`version=${version}`)
  } else if (cmd === 'build') {
    const bad = buildProblems(resolve(root, 'packages/desktop/release'), version)
    stop(bad.length ? `this build is not fit for a release:\n${bad.map((b) => `- ${b}`).join('\n')}` : undefined)
    console.log(`Tabs ${version}: every helper is in the app, and ${FEED} matches the files`)
  } else throw new Error('usage: release-check.mjs guard | version <stable|beta> | build')
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try { main(process.argv.slice(2)) } catch (e) { console.error(`release-check: ${e.message}`); process.exit(1) }
}
