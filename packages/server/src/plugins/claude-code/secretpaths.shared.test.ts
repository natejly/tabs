// The computer helper and the coding sessions refuse the same places: both build from protocol's list, and this holds them to it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { HOME_SECRETS, HOME_SECRETS_CODING_ONLY } from '@boathouse/protocol'
import { deniedCommand, deniedPath } from '../../../../daemon/src/deny.js'
import type { PolicyInput } from './policy.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shared-secrets-')))
const home = path.join(root, 'home'), wt = path.join(root, 'work'), data = path.join(root, 'data')
for (const d of [home, wt, data]) fs.mkdirSync(d)
const realHome = process.env.HOME
process.env.HOME = home // before policy.ts loads: it reads the home folder once
const { classify } = await import('./policy.js')
const { secretDest } = await import('./secretpaths.js')
const { resolveIn } = await import('./worktreefiles.js')
const { denyPaths } = await import('../codex-cli/profile.js')
after(() => { process.env.HOME = realHome; fs.rmSync(root, { recursive: true, force: true }) })

const deny = { home, dataRoot: data }
const pi = (toolName: string, toolInput: Record<string, unknown>, extra: Partial<PolicyInput> = {}): PolicyInput => ({ toolName, toolInput, cwd: wt, dataRoot: data, ...extra })
const all = [...HOME_SECRETS, ...HOME_SECRETS_CODING_ONLY]
const link = (rel: string) => `link-${all.indexOf(rel)}`
for (const rel of all) { fs.mkdirSync(path.join(home, rel), { recursive: true }); fs.writeFileSync(path.join(home, rel, 'a.txt'), 'x'); fs.symlinkSync(path.join(home, rel), path.join(wt, link(rel))) }

const codingRefuses = (rel: string): void => {
  const dir = path.join(home, rel), file = path.join(dir, 'a.txt')
  for (const p of [`~/${rel}`, dir, file, `${link(rel)}/a.txt`]) {
    for (const [tool, input] of [['Read', { file_path: p }], ['Write', { file_path: p, content: 'x' }], ['Grep', { pattern: 'x', path: p }], ['Glob', { pattern: '*', path: p }], ['LS', { path: p }]] as const) assert.equal(classify(pi(tool, input)).r, 'ask', `coding ${tool} ${p}`)
    assert.equal(classify(pi('Bash', { command: `cat "${p.replace(/^~/, '$HOME')}"` })).r, 'ask', `coding cat ${p}`)
  }
  assert.ok(secretDest(data, dir), `a project in ${rel}`)
  assert.throws(() => resolveIn({ root: wt, dataRoot: data }, `${link(rel)}/a.txt`), /.*/, `Files view ${rel}`)
  assert.ok(denyPaths(data, home).includes(dir), `Codex profile ${rel}`)
}

test('every shared place is refused by both sides: the folder, what is in it, a command that names it, and a link to it', () => {
  for (const rel of HOME_SECRETS) {
    const dir = path.join(home, rel)
    for (const p of [dir, path.join(dir, 'a.txt'), fs.realpathSync(path.join(wt, link(rel), 'a.txt'))]) assert.ok(deniedPath(p, deny), `helper ${p}`)
    for (const p of [`"$HOME/${rel}/a.txt"`, `"${dir}"`]) assert.ok(deniedCommand(`cat ${p}`, deny), `helper cat ${p}`)
    codingRefuses(rel)
  }
})

test('a place marked coding side only is refused whole to coding sessions; the helper refuses just the sign-in files in it', () => {
  for (const rel of HOME_SECRETS_CODING_ONLY) { codingRefuses(rel); assert.ok(!deniedPath(path.join(home, rel, 'a.txt'), deny), `helper ${rel}`) }
  const files = ['.claude/.credentials.json', '.docker/config.json', '.cache/huggingface/token', '.cache/huggingface/stored_tokens', '.terraform.d/credentials.tfrc.json']
  for (const f of files) { assert.ok(deniedPath(path.join(home, f), deny), `helper ${f}`); assert.ok(deniedCommand(`cat ~/${f}`, deny), `helper cat ${f}`) }
  assert.deepEqual(HOME_SECRETS_CODING_ONLY.filter((d) => !files.some((f) => f.startsWith(`${d}/`))), [], 'each has its sign-in file on the helper side')
})
