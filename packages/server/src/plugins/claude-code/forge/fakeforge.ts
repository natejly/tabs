// Test helper (not a test file): fake glab, az and tea on PATH, in the style of fakecodex.mjs. Nothing here touches a real forge or a credential file.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakeforge.mjs')
export interface FakeForge {
  dir: string
  /** Every spawned program with its argv, e.g. ['glab', 'mr', 'view', '7', '--output', 'json']. */
  calls(): string[][]
  /** The folder each call ran in, in order. */
  cwds(): string[]
  signedOut(): void
  noExtension(): void
  offline(): void
  /** glab: `mr view <ref>`; az: `repos pr show --id <ref>`. */
  pr(ref: string, j: unknown): void
  azList(branch: string, j: unknown): void
  teaList(j: unknown): void
  teaLogins(j: unknown): void
  /** 'all': PATH is the three fakes, git and node only (no real forge CLI reachable); 'none': git only (no CLI installed). Returns the restore. */
  install(mode?: 'all' | 'none'): () => void
  cleanup(): void
}
export function fakeForge(): FakeForge {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-forge-')))
  fs.mkdirSync(path.join(dir, 'bin')); fs.mkdirSync(path.join(dir, 'gitonly'))
  for (const n of ['glab', 'az', 'tea']) { fs.copyFileSync(SCRIPT, path.join(dir, 'bin', n)); fs.chmodSync(path.join(dir, 'bin', n), 0o755) }
  fs.symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), path.join(dir, 'gitonly', 'git'))
  const key = (r: string) => r.replace(/[/:]/g, '_')
  const put = (f: string, v: unknown) => fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v))
  return {
    dir,
    calls: () => { try { return fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]) } catch { return [] } },
    cwds: () => { try { return fs.readFileSync(path.join(dir, 'cwds.log'), 'utf8').split('\n').filter(Boolean).map((c) => fs.realpathSync(c)) } catch { return [] } },
    signedOut: () => put('signedout', ''), noExtension: () => put('noext', ''), offline: () => put('offline', ''),
    pr: (ref, j) => put(`pr-${key(ref)}.json`, j), azList: (b, j) => put(`list-${key(b)}.json`, j), teaList: (j) => put('tealist.json', j), teaLogins: (j) => put('logins.json', j),
    install(mode = 'all') {
      const was = { PATH: process.env.PATH, dir: process.env.FAKE_FORGE_DIR }
      process.env.FAKE_FORGE_DIR = dir
      // never the real PATH: a real gh, glab, az or tea must be unreachable. The fakes run under node, so its folder (which holds no forge CLI) stays.
      process.env.PATH = mode === 'all' ? [path.join(dir, 'bin'), path.join(dir, 'gitonly'), path.dirname(process.execPath)].join(path.delimiter) : path.join(dir, 'gitonly')
      return () => { process.env.PATH = was.PATH; if (was.dir === undefined) delete process.env.FAKE_FORGE_DIR; else process.env.FAKE_FORGE_DIR = was.dir }
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  }
}
