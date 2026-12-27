// The computer helper and the coding sessions refuse the same places: both build from protocol's list, and this holds them to it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { HOME_SECRETS, HOME_SECRETS_CODING_ONLY } from '@boathouse/protocol'
import { FOLDER_FILE } from '@boathouse/protocol/dataroot'
import { deniedCommand, deniedPath } from '../../../../daemon/src/deny.js'
import type { PolicyInput } from './policy.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shared-secrets-')))
const home = path.join(root, 'users', 'me'), wt = path.join(root, 'work'), data = path.join(root, 'data') // the worktree is not beside the home folder: policy.ts asks for everything there as another user's home, whatever the list says
for (const d of [home, wt, data]) fs.mkdirSync(d, { recursive: true })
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
const link = (rel: string) => `link-${all.includes(rel) ? all.indexOf(rel) : rel}`
const plant = (rel: string, name: string): void => { fs.mkdirSync(path.join(home, rel), { recursive: true }); fs.writeFileSync(path.join(home, rel, 'a.txt'), 'x'); for (const at of [wt, home]) fs.symlinkSync(path.join(home, rel), path.join(at, name)) }
for (const rel of all) plant(rel, link(rel))
const PLAIN = 'Documents/notes' // an ordinary folder, linked the same way: shows that a refusal is about the place and not about the link
plant(PLAIN, 'link-plain')

const reads = (p: string) => [['Read', { file_path: p }], ['Grep', { pattern: 'x', path: p }], ['Glob', { pattern: '*', path: p }], ['LS', { path: p }], ['Bash', { command: `cat "${p.replace(/^~/, '$HOME')}"` }]] as const
const SECRET_REASON = /^touches (a folder of )?secrets or credentials \(/
const codingRefuses = (rel: string): void => {
  const dir = path.join(home, rel), file = path.join(dir, 'a.txt')
  for (const p of [`~/${rel}`, dir, file, `${link(rel)}/a.txt`]) {
    for (const [tool, input] of [...reads(p), ['Write', { file_path: p, content: 'x' }] as const]) { const v = classify(pi(tool, input)); assert.equal(v.r, 'ask', `coding ${tool} ${p}`); assert.match(v.why, SECRET_REASON, `coding ${tool} ${p}`) }
  }
  assert.ok(secretDest(data, dir), `a project in ${rel}`)
  for (const p of [`${rel}/a.txt`, `${link(rel)}/a.txt`]) assert.throws(() => resolveIn({ root: home, dataRoot: data }, p), /Hidden: a folder of secrets or credentials/, `Files view ${p}`) // of a session in the home folder: a link out of any other worktree is refused wherever it goes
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

test('an ordinary folder under home, and a link to it, is refused by neither side', () => {
  for (const p of [`~/${PLAIN}`, path.join(home, PLAIN, 'a.txt'), 'link-plain', 'link-plain/a.txt']) for (const [tool, input] of reads(p)) assert.notEqual(classify(pi(tool, input)).r, 'ask', `coding ${tool} ${p}`)
  for (const p of [`${PLAIN}/a.txt`, 'link-plain/a.txt']) assert.equal(resolveIn({ root: home, dataRoot: data }, p).rel, `${PLAIN}/a.txt`)
  assert.equal(secretDest(data, path.join(home, PLAIN)), undefined)
  assert.ok(!deniedPath(path.join(home, PLAIN, 'a.txt'), deny))
  assert.ok(!deniedCommand(`cat "$HOME/${PLAIN}/a.txt"`, deny))
})

test('a place marked coding side only is refused whole to coding sessions; the helper refuses just the sign-in files in it', () => {
  for (const rel of HOME_SECRETS_CODING_ONLY) { codingRefuses(rel); assert.ok(!deniedPath(path.join(home, rel, 'a.txt'), deny), `helper ${rel}`) }
  const files = ['.claude/.credentials.json', '.docker/config.json', '.cache/huggingface/token', '.cache/huggingface/stored_tokens', '.terraform.d/credentials.tfrc.json']
  for (const f of files) { assert.ok(deniedPath(path.join(home, f), deny), `helper ${f}`); assert.ok(deniedCommand(`cat ~/${f}`, deny), `helper cat ${f}`) }
  assert.deepEqual(HOME_SECRETS_CODING_ONLY.filter((d) => !files.some((f) => f.startsWith(`${d}/`))), [], 'each has its sign-in file on the helper side')
})

test('a folder that was the data folder before, or is about to be, is refused by both sides like the one in use', () => {
  const used = 'Tabs Restore', next = 'Next one', dir = (d: string) => path.join(home, d)
  for (const d of [used, next]) plant(d, `link-${d}`)
  const all = () => [used, next].flatMap((d) => [deniedPath(path.join(dir(d), 'a.txt'), deny), deniedCommand(`cat "$HOME/${d}/a.txt"`, deny), !!secretDest(data, dir(d)), denyPaths(data, home).includes(dir(d))])
  assert.deepEqual(new Set(all()), new Set([false]))
  fs.rmSync(path.join(home, FOLDER_FILE), { recursive: true }) // planted as a folder above, like every name in the list
  fs.writeFileSync(path.join(home, FOLDER_FILE), JSON.stringify({ next: { root: dir(next), seq: 0 }, before: [dir(used)] }))
  try {
    assert.deepEqual(new Set(all()), new Set([true]))
    codingRefuses(used)
  } finally { fs.rmSync(path.join(home, FOLDER_FILE)) }
})
