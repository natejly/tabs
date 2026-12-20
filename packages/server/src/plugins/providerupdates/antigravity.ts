import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

/**
 * Antigravity's managed runtime: a copy of Google's `agy` that Tabs downloads when the vendor installer fails or has no build for this Mac.
 * Layout follows T3 Code's (MIT) design: a release manifest per platform, a sha512 check, one executable pulled out of the archive, kept under
 * `<root>/versions/<id>/` with an `active.json` pointer. Built against a fake server: the live manifest host was never reached from here.
 */
export const MANIFEST_BASE = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests'
const ASSET_PREFIX = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/'
const MAX_DOWNLOAD = 512 * 1024 * 1024
const MAX_EXE = 512 * 1024 * 1024
const FREE_MARGIN = 256 * 1024 * 1024

export interface Asset { version: string; url: string; sha512: string; exe: string; format: 'tar.gz' | 'executable' }
/** `darwin_arm64`-style key Google's manifests use, or null on a platform with no build. */
export function target(platform: string, arch: string, musl = false): string | null {
  if (!['darwin', 'linux', 'win32'].includes(platform) || !['x64', 'arm64'].includes(arch)) return null
  return `${platform === 'win32' ? 'windows' : platform}_${arch === 'x64' ? 'amd64' : arch}${platform === 'linux' && musl ? '_musl' : ''}`
}
/** A manifest becomes an asset only when its url is the one Google's storage lays out for exactly this version and platform. */
export function parseRelease(v: unknown, platform: string, arch: string, musl = false): Asset | null {
  const m = v as { version?: unknown; url?: unknown; sha512?: unknown } | null
  if (!m || typeof m.version !== 'string' || typeof m.url !== 'string' || typeof m.sha512 !== 'string') return null
  if (!/^\d+\.\d+\.\d+$/.test(m.version) || !/^[a-fA-F0-9]{128}$/.test(m.sha512) || !target(platform, arch, musl)) return null
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'windows' : 'linux'
  const cpu = arch === 'x64' ? 'x64' : 'arm64'
  const suffix = platform === 'linux' && musl ? '_musl' : ''
  const ext = platform === 'win32' ? 'exe' : 'tar.gz'
  const folder = `${platform === 'win32' ? 'windows' : platform}-${arch === 'arm64' ? 'arm' : 'x64'}${suffix ? '-musl' : ''}`
  const prefix = `${ASSET_PREFIX}${m.version}-`
  const rest = m.url.startsWith(prefix) ? m.url.slice(prefix.length) : ''
  if (!/^\d+\//.test(rest) || rest.replace(/^\d+\//, '') !== `${folder}/cli_${os}_${cpu}${suffix}.${ext}`) return null
  return { version: m.version, url: m.url, sha512: m.sha512.toLowerCase(), exe: platform === 'win32' ? 'agy.exe' : 'antigravity', format: platform === 'win32' ? 'executable' : 'tar.gz' }
}

export interface Deps {
  fetch(url: string, init?: { signal?: AbortSignal }): Promise<{ ok: boolean; status: number; body: ReadableStream<Uint8Array> | null; json(): Promise<unknown> }>
  /** `tar` with these arguments; resolves its stdout. */
  tar(args: string[]): Promise<string>
  free(dir: string): number
  platform: string
  arch: string
  musl?: boolean
}
const realTar = (args: string[]) => new Promise<string>((resolve, reject) => execFile('tar', args, { maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (e, out) => (e ? reject(e) : resolve(String(out)))))
export const realDeps = (): Deps => ({
  fetch: (url, init) => fetch(url, { ...init, redirect: 'follow' }) as never,
  tar: realTar,
  free: (dir) => { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize) },
  platform: process.platform, arch: process.arch,
})

const record = (dir: string) => path.join(dir, '.install-complete.json')
const idOf = (a: Asset) => a.sha512.slice(0, 64)

/** The managed `agy`, when one is installed and its record and executable still agree. */
export function managedBinary(root: string, platform: string = process.platform): string | undefined {
  try {
    const { releaseId } = JSON.parse(fs.readFileSync(path.join(root, 'active.json'), 'utf8')) as { releaseId?: unknown }
    if (typeof releaseId !== 'string' || !/^[a-f0-9]{64}$/.test(releaseId)) return undefined
    const dir = path.join(root, 'versions', releaseId)
    const rec = JSON.parse(fs.readFileSync(record(dir), 'utf8')) as { releaseId?: string; executable?: { name?: string; bytes?: number } }
    const name = rec.executable?.name
    if (rec.releaseId !== releaseId || !name || name !== path.basename(name)) return undefined
    const exe = path.join(dir, name)
    const st = fs.statSync(exe)
    return st.isFile() && st.size === rec.executable?.bytes && (platform === 'win32' || (st.mode & 0o111) !== 0) ? exe : undefined
  } catch { return undefined }
}

export function removeManaged(root: string): void { fs.rmSync(root, { recursive: true, force: true }) }

/** Downloads, verifies and activates the managed runtime. Throws a sentence the owner can read; nothing is activated unless every check passed. */
export async function installManaged(root: string, d: Deps, o: { onLine(l: string): void; signal: AbortSignal; base?: string }): Promise<{ version: string; path: string }> {
  const tgt = target(d.platform, d.arch, d.musl)
  if (!tgt) throw new Error(`Google has no Antigravity runtime for ${d.platform} ${d.arch}.`)
  o.onLine(`Looking up the latest Antigravity runtime for ${tgt}`)
  const res = await d.fetch(`${o.base ?? MANIFEST_BASE}/${tgt}.json`, { signal: o.signal })
  if (!res.ok) throw new Error(`Google's release list answered ${res.status}.`)
  const asset = parseRelease(await res.json(), d.platform, d.arch, d.musl)
  if (!asset) throw new Error("Google's release list did not describe a runtime Tabs can verify.")
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  if (d.free(root) < MAX_DOWNLOAD + MAX_EXE + FREE_MARGIN) throw new Error('Not enough free disk space for the Antigravity runtime (about 1.25 GiB).')
  const id = idOf(asset), versions = path.join(root, 'versions'), dest = path.join(versions, id)
  fs.mkdirSync(versions, { recursive: true, mode: 0o700 })
  const work = fs.mkdtempSync(path.join(root, 'tmp-'))
  try {
    o.onLine(`Downloading Antigravity ${asset.version}`)
    const got = await d.fetch(asset.url, { signal: o.signal })
    if (!got.ok || !got.body) throw new Error(`The download answered ${got.status}.`)
    const file = path.join(work, asset.format === 'tar.gz' ? 'agy.tar.gz' : asset.exe)
    const hash = crypto.createHash('sha512')
    let bytes = 0
    const counted = Readable.fromWeb(got.body as never).on('data', (c: Buffer) => { bytes += c.length; hash.update(c); if (bytes > MAX_DOWNLOAD) counted.destroy(new Error('The download is larger than expected.')) })
    await pipeline(counted, fs.createWriteStream(file, { mode: 0o600 }), { signal: o.signal })
    if (hash.digest('hex') !== asset.sha512) throw new Error('The download did not match Google\'s checksum, so it was thrown away.')
    o.onLine('Checksum matches')
    const out = path.join(work, 'exe')
    if (asset.format === 'tar.gz') {
      // Exactly one regular file with the expected name, no path tricks: extract that one member to stdout-equivalent by name.
      const names = (await d.tar(['-tzf', file])).split('\n').map((s) => s.trim()).filter(Boolean)
      const only = names.filter((n) => n.replace(/^\.\//, '') === asset.exe)
      if (only.length !== 1 || names.some((n) => n.startsWith('/') || n.split('/').includes('..'))) throw new Error('The archive does not hold the expected runtime.')
      const verbose = await d.tar(['-tvzf', file])
      if (verbose.split('\n').some((l) => /^[lh]/.test(l.trim()))) throw new Error('The archive holds links, which Tabs does not unpack.')
      fs.mkdirSync(out)
      await d.tar(['-xzf', file, '-C', out, only[0]!])
    } else { fs.mkdirSync(out); fs.renameSync(file, path.join(out, asset.exe)) }
    const exe = path.join(out, asset.exe.replace(/^\.\//, ''))
    const st = fs.lstatSync(exe)
    if (!st.isFile() || st.size === 0 || st.size > MAX_EXE) throw new Error('The runtime in the archive is not a usable file.')
    if (d.platform !== 'win32') fs.chmodSync(exe, 0o755)
    fs.writeFileSync(record(out), JSON.stringify({ releaseId: id, version: asset.version, executable: { name: asset.exe, bytes: st.size } }), { mode: 0o600 })
    fs.rmSync(dest, { recursive: true, force: true })
    fs.renameSync(out, dest)
    const ptr = path.join(root, `active.json.${process.pid}.tmp`)
    fs.writeFileSync(ptr, JSON.stringify({ releaseId: id }), { mode: 0o600 })
    fs.renameSync(ptr, path.join(root, 'active.json'))
    o.onLine(`Installed Antigravity ${asset.version}`)
    for (const old of fs.readdirSync(versions)) if (old !== id) fs.rmSync(path.join(versions, old), { recursive: true, force: true })
    const p = managedBinary(root, d.platform)
    if (!p) throw new Error('The runtime was unpacked but did not verify.')
    return { version: asset.version, path: p }
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}
