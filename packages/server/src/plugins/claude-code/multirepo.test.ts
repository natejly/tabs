import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { gitmodulesPaths, parseCodeWorkspace, projectRepos, scanFolder } from './multirepo.js'
import { createTaskFolder, removeTaskRepos } from './taskfolder.js'
import { parseIgnoreRepositories } from './projectfile.js'

const sh = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' })
const mk = (root: string, name: string, commit = true): string => {
  const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); sh(d, 'init', '-q', '-b', 'main')
  if (commit) { fs.writeFileSync(path.join(d, 'a.txt'), name); sh(d, 'add', '.'); sh(d, 'commit', '-q', '-m', 'init') }
  return d
}

test('parsers: workspace file, gitmodules, ignore list', () => {
  assert.deepEqual(parseCodeWorkspace('{ // c\n "folders": [{"path": "api"}, {"path": "/abs"},], }', '/w'), ['/w/api', '/abs'])
  assert.deepEqual(gitmodulesPaths('[submodule "x"]\n\tpath = libs/x\n'), ['libs/x'])
  assert.deepEqual(parseIgnoreRepositories('{"ignoreRepositories":["./vendor/big/","x"]}'), ['vendor/big', 'x'])
})

test('a plain folder of repositories: discovery, selection, task folder, removal', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mr-')))
  try {
    const proj = path.join(tmp, 'shop'); fs.mkdirSync(path.join(proj, 'packages'), { recursive: true })
    const api = mk(proj, 'api'); const web = mk(path.join(proj, 'packages'), 'web'); mk(proj, 'empty', false)
    fs.writeFileSync(path.join(proj, 'README.md'), 'hi')
    const ext = mk(tmp, 'tools')
    const list = await projectRepos({ path: proj, vcs: 'none', folders: [ext] })
    assert.deepEqual(list.repos.map((r) => r.name).sort(), ['api', 'empty', 'packages/web', 'tools'])
    assert.equal(list.repos.find((r) => r.name === 'empty')!.empty, true)
    assert.deepEqual(list.repos.filter((r) => r.selected).map((r) => r.name).sort(), ['api', 'packages/web', 'tools'])
    assert.equal(scanFolder(proj).length, 3)
    const made = await createTaskFolder({ id: 'p', label: 'shop', path: proj, base: 'origin/main', vcs: 'none', folders: [ext] }, { branch: 'feat/x', parent: path.join(tmp, 'wt'), selected: [api, web, ext], sid: 'sid1' })
    assert.equal(made.repos.length, 3)
    assert.equal(fs.readFileSync(path.join(made.projectPath, 'api', 'a.txt'), 'utf8'), 'api')
    assert.equal(fs.readFileSync(path.join(made.projectPath, 'packages', 'web', 'a.txt'), 'utf8'), 'web')
    assert.ok(fs.lstatSync(path.join(made.projectPath, 'README.md')).isSymbolicLink())
    assert.equal(made.extraDirs.length, 1) // the tracked folder outside the project
    for (const r of made.repos) assert.equal(sh(r.cwd, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feat/x')
    await assert.rejects(createTaskFolder({ id: 'p', label: 's', path: proj, base: 'x', vcs: 'none' }, { branch: 'feat/y', parent: path.join(tmp, 'wt'), selected: [path.join(tmp, 'nope')], sid: 's2' }), /not one of this project/)
    const kept = await removeTaskRepos({ id: 'sid1', taskFolder: made.root, taskRepos: made.repos })
    assert.deepEqual(kept, [])
    assert.equal(fs.existsSync(made.root), false)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})
