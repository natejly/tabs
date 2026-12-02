// Test helper (not a test file): a real local bare remote, a clone of it, and a fake `gh` on PATH. Nothing here touches a real remote.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const sh = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

export interface Fix { dir: string; bare: string; repo: string; g(cwd: string, ...a: string[]): string; /** Commit a file on origin/main from a second clone, so the local clone is behind. Returns the new tip sha. */ advance(name: string): string; cleanup(): void }

/** `remote: false` gives a plain repo with no origin. The clone has one commit on main, pushed. */
export function fixture(o: { remote?: boolean } = {}): Fix {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-fix-')))
  const bare = path.join(dir, 'remote.git')
  const repo = path.join(dir, 'repo')
  if (o.remote === false) {
    fs.mkdirSync(repo)
    sh(repo, 'init', '-q', '-b', 'main')
    sh(repo, 'config', 'user.name', 't'); sh(repo, 'config', 'user.email', 't@t') // the code under test commits with the repo's own identity: a host with no global one (CI, a fresh machine) must not fail these
    fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n')
    sh(repo, 'add', '.'); sh(repo, 'commit', '-q', '-m', 'init')
  } else {
    sh(dir, 'init', '-q', '--bare', '-b', 'main', bare)
    sh(dir, 'clone', '-q', bare, repo)
    sh(repo, 'config', 'user.name', 't'); sh(repo, 'config', 'user.email', 't@t')
    sh(repo, 'checkout', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n')
    sh(repo, 'add', '.'); sh(repo, 'commit', '-q', '-m', 'init')
    sh(repo, 'push', '-q', '-u', 'origin', 'main')
  }
  return {
    dir, bare, repo, g: sh,
    advance(name) {
      const other = path.join(dir, `other-${name}`)
      sh(dir, 'clone', '-q', bare, other)
      fs.writeFileSync(path.join(other, name), 'x\n')
      sh(other, 'add', '.'); sh(other, 'commit', '-q', '-m', `advance ${name}`)
      sh(other, 'push', '-q', 'origin', 'main')
      return sh(other, 'rev-parse', 'HEAD').trim()
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  }
}

const GH = `#!/bin/sh
d="$FAKE_GH_DIR"
echo "$@" >> "$d/calls.log"
case "$1" in
  --version) echo "gh version 2.0.0"; exit 0 ;;
  auth) if [ -f "$d/signedout" ]; then echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1; fi; exit 0 ;;
  pr) if [ "$2" = create ]; then if [ -f "$d/createfail" ]; then echo "GraphQL: boom" >&2; exit 1; fi; if [ -f "$d/created.url" ]; then cat "$d/created.url"; else echo https://github.com/o/r/pull/9; fi; exit 0; fi
      key=$(printf '%s' "$3" | tr '/:' '__')
      if [ -f "$d/pr-$key.json" ]; then cat "$d/pr-$key.json"; exit 0; fi
      if [ -f "$d/offline" ]; then echo "error connecting to api.github.com" >&2; exit 1; fi
      echo "no pull requests found for branch \\"$3\\"" >&2; exit 1 ;;
esac
exit 2
`
export interface FakeGh { dir: string; calls(): string[]; /** The PR a `gh pr view <ref>` returns (ref: a branch, number or URL). */ pr(ref: string, j: Partial<{ url: string; number: number; state: string; isDraft: boolean; headRefName: string; statusCheckRollup: unknown[] }>): void; signedOut(): void; offline(): void; /** Put it first on PATH (or `none`: git only, so gh is not installed). Returns the restore. */ install(mode?: 'gh' | 'none'): () => void; cleanup(): void }
export function fakeGh(): FakeGh {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-gh-')))
  fs.mkdirSync(path.join(dir, 'bin'))
  fs.writeFileSync(path.join(dir, 'bin', 'gh'), GH, { mode: 0o755 })
  fs.mkdirSync(path.join(dir, 'gitonly'))
  fs.symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), path.join(dir, 'gitonly', 'git'))
  const key = (r: string) => r.replace(/[/:]/g, '_')
  return {
    dir,
    calls: () => { try { return fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean) } catch { return [] } },
    pr: (ref, j) => fs.writeFileSync(path.join(dir, `pr-${key(ref)}.json`), JSON.stringify({ url: 'https://github.com/o/r/pull/7', number: 7, state: 'OPEN', isDraft: false, headRefName: 'x', statusCheckRollup: [], ...j })),
    signedOut: () => fs.writeFileSync(path.join(dir, 'signedout'), ''),
    offline: () => fs.writeFileSync(path.join(dir, 'offline'), ''),
    install(mode = 'gh') {
      const was = { PATH: process.env.PATH, dir: process.env.FAKE_GH_DIR }
      process.env.FAKE_GH_DIR = dir
      process.env.PATH = mode === 'gh' ? `${path.join(dir, 'bin')}${path.delimiter}${was.PATH}` : path.join(dir, 'gitonly')
      return () => { process.env.PATH = was.PATH; if (was.dir === undefined) delete process.env.FAKE_GH_DIR; else process.env.FAKE_GH_DIR = was.dir }
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  }
}
