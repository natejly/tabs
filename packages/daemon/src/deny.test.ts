import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { APP_PROFILES, HOME_SECRETS } from '@boathouse/protocol'
import { deniedCommand, deniedPath } from './deny.js'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'deny-home-')))
const data = join(home, '.boathouse')
mkdirSync(data, { recursive: true })
const ctx = { home, dataRoot: data }
const undoRoot = mkdtempSync(join(tmpdir(), 'deny-undo-')) // the default is the owner's own data folder

test('linux credential stores are denied', () => {
  for (const rel of [
    '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.mozilla', 'snap/chromium', 'snap/firefox',
    '.local/share/keyrings', '.password-store', '.config/Slack', '.config/1Password', '.thunderbird',
  ]) {
    const dir = join(home, rel)
    assert.ok(deniedPath(dir, ctx), `read ${rel}`)
    assert.ok(deniedPath(join(dir, 'Default', 'Login Data'), ctx), `read inside ${rel}`) // read and ls both reach deniedPath
    assert.ok(deniedCommand(`cat ~/${rel}/x`, ctx), `shell ~ ${rel}`)
    assert.ok(deniedCommand(`ls ${dir}`, ctx), `shell abs ${rel}`)
  }
  for (const rel of ['.config/some-other-app', 'snap/other', 'Documents/.mozilla-notes'])
    assert.ok(!deniedPath(join(home, rel, 'x'), ctx), `allowed ${rel}`)
})

// ---- the refusal text: the data folder gets an actionable one, everything else keeps the generic text ----
import { createExecutor } from './executor.js'
import { commandDenial, DENIED_COMMAND, DENIED_DATA_ROOT, DENIED_PATH } from './deny.js'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'

test('a command naming the data folder is refused with the library_export text; other denials keep the generic one', () => {
  const lib = `${data}/library/3f9a8c1e-4b2d-4c7a-9e51-0a1b2c3d4e5c/Econ Memo.docx`
  for (const c of [
    `soffice --headless --convert-to pdf --outdir /tmp/econpdf "${lib}"`, `cat ~/.boathouse/library/x.docx`, `cp $HOME/.boathouse/db.sqlite /tmp`, `cat ${data}/.env`, // an .env under the data folder is a data-folder read first
  ]) assert.equal(commandDenial(c, ctx), DENIED_DATA_ROOT, c)
  assert.match(DENIED_DATA_ROOT, /^Tabs' data folder is off-limits to commands; use library_export to get a copy of a Library file\.$/)
  for (const c of ['sudo ls', 'cat ~/.ssh/id_rsa', 'cat .env', 'rm -rf ~/*']) assert.equal(commandDenial(c, ctx), DENIED_COMMAND, c)
  for (const c of ['ls ~/Documents', 'soffice --convert-to pdf /tmp/x.docx']) assert.equal(commandDenial(c, ctx), undefined, c)
  assert.equal(deniedCommand(`cat ${lib}`, ctx), true, 'still denied: only the words changed')
})

test('executor: an exec naming the data folder is refused with the actionable text and never spawns', async () => {
  const frames: ResponseFrame[] = []
  const ex = createExecutor({ journal: null, undoRoot, getSettings: () => ({ localToolPermission: 'always', localRoot: home }), send: (f) => frames.push(f), deny: ctx })
  await ex.handle({ type: 'exec', requestId: 'd1', kind: 'shell', command: `soffice --headless --convert-to pdf --outdir /tmp/econpdf "${data}/library/ab/Econ Memo.docx"`, timeoutSec: 30, authorizedBy: 'approval' })
  assert.deepEqual(frames.map((f) => f.type), ['refused'])
  assert.equal((frames[0] as { reason: string }).reason, DENIED_DATA_ROOT)
})

// ---- the shared list (protocol's HOME_SECRETS): every place, by path and by command text, and the work that must still pass ----
/** Every way a shell writes a path under home. A path with spaces is quoted or has them escaped. */
const spelled = (rel: string, at = home): string[] => ['~', '$HOME', '${HOME}', at].flatMap((h) => (rel.includes(' ') ? [`"${h}/${rel}"`, `${h}/${rel.replace(/ /g, '\\ ')}`] : [`${h}/${rel}`]))

test('every place on the shared list is denied: the folder, what is in it, and any command that names it', () => {
  for (const rel of HOME_SECRETS) {
    assert.ok(deniedPath(join(home, rel), ctx), rel)
    assert.ok(deniedPath(join(home, rel, 'a', 'b.json'), ctx), `inside ${rel}`)
    for (const c of [...spelled(rel).map((p) => `ls -la ${p}; true`), ...spelled(`${rel}/a/b.json`).map((p) => `cat ${p}`)]) assert.ok(deniedCommand(c, ctx), c)
  }
})

/** Sign-in files by their real names, Linux and macOS: the app's own profile (each name it has had), the coding tools, shells and clouds. */
const SIGN_INS = [
  ...APP_PROFILES.flatMap((p) => (p.includes('@') ? [`${p}/desktop/Cookies`] : [`${p}/Cookies`, `${p}/Partitions/web/Cookies`])),
  '.codex/auth.json', '.codex/.credentials.json', '.cursor/cli-config.json', '.cursor/mcp.json', '.config/cursor/auth.json', '.config/Cursor/User/globalStorage/state.vscdb', 'Library/Application Support/Cursor/User/globalStorage/state.vscdb',
  '.grok/auth.json', '.gemini/oauth_creds.json', '.local/share/opencode/auth.json', '.config/github-copilot/hosts.json', '.claude/.credentials.json', '.claude.json',
  '.azure/msal_token_cache.json', '.kube/prod.yaml', '.docker/config.json', '.cache/huggingface/token', '.terraform.d/credentials.tfrc.json', '.zsh_history', '.bash_history',
]
const b64 = (s: string) => Buffer.from(s).toString('base64')
/** A helper whose home is `at`: sends it one frame and gives back what it answered. */
function helperAt(at: string, deny = ctx) {
  let frames: ResponseFrame[] = []
  const ex = createExecutor({ journal: null, undoRoot, getSettings: () => ({ localToolPermission: 'always', localRoot: at }), send: (x) => frames.push(x), deny })
  return async (f: Record<string, unknown> & { type: string }): Promise<ResponseFrame[]> => {
    frames = []
    await ex.handle({ requestId: 'x', authorizedBy: 'approval', ...f } as unknown as RequestFrame)
    return frames
  }
}
const handled = helperAt(home)

test('executor: a sign-in file is refused for read, chunked read, list, upload and a command, by its own path and through a link', async () => {
  for (const [i, rel] of SIGN_INS.entries()) {
    const file = join(home, rel)
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, 'PRIVATE')
    const toFile = join(home, `link-file-${i}`), toDir = join(home, `link-dir-${i}`)
    symlinkSync(file, toFile); symlinkSync(dirname(file), toDir)
    const paths = [file, toFile, ...(dirname(file) === home ? [] : [join(toDir, rel.split('/').pop()!)])]
    for (const path of paths) for (const f of [
      { type: 'read', path }, { type: 'read_chunk', path, offset: 0, length: 10 }, { type: 'ls', path }, { type: 'upload', path, contentBase64: b64('x') },
      { type: 'upload_chunk', path, transferId: 'a1b2c3d4e5f6a7b8', offset: 0, total: 1, contentBase64: b64('x'), sha256: '0' },
    ]) {
      const r = await handled(f)
      assert.deepEqual(r.map((x) => x.type === 'refused' && x.reason), [DENIED_PATH], `${f.type} ${path}`)
    }
    for (const p of spelled(rel)) assert.deepEqual((await handled({ type: 'exec', kind: 'shell', command: `cat ${p}`, timeoutSec: 5 })).map((x) => x.type), ['refused'], p)
    assert.equal(readFileSync(file, 'utf8'), 'PRIVATE')
  }
  for (const rel of ['.codex', '.config/Boathouse', 'Library/Application Support/Boathouse']) assert.deepEqual((await handled({ type: 'ls', path: join(home, rel) })).map((x) => x.type), ['refused'], rel) // the folder's names too
})

test('ordinary work under home still passes: projects, settings, checkouts and programs kept by the coding tools, and files the app handed over', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'deny-work-'))) // its own: on a Mac's disk `.config/Cursor` (settings) and the `.config/cursor` the sign-in test makes are one folder
  const ctx = { home, dataRoot: join(home, '.boathouse') }, handled = helperAt(home, ctx)
  const fine = [
    'projects/site/README.md', 'Documents/notes.txt', 'Downloads/report.pdf', '.zshrc', '.bashrc', '.gitconfig', '.config/nvim/init.lua', '.config/Code/User/settings.json', '.config/Cursor/User/settings.json', 'Library/Application Support/Cursor/User/settings.json',
    '.claude/settings.json', '.claude/CLAUDE.md', '.claude/skills/x/SKILL.md', '.claude/projects/p/s.jsonl', '.docker/cli-plugins/docker-compose', '.docker/contexts/meta/x.json', '.cache/huggingface/hub/m/config.json', '.terraform.d/plugin-cache/x', '.cargo/config.toml',
    '.codex/worktrees/ab/site/src/a.ts', '.cursor/worktrees/site/x/a.ts', '.t3/worktrees/site/feat-x/a.ts', '.local/share/opencode/worktree/p/x/a.ts', '.gemini/antigravity/scratch/site/a.ts', '.codex/packages/standalone/current/bin/codex', '.grok/bin/grok',
    'projects/site/.codex/config.toml', 'projects/site/.cursor/rules/a.mdc', 'projects/.config/Boathouse/x', // a project's own folder of that name
    '.config/Boathouse/bot-downloads/a1/report.pdf', 'Library/Application Support/Boathouse/bot-downloads/a1/report.pdf', '.config/@grokbot/desktop/bot-downloads/a1/report.pdf', 'Library/Application Support/Boathouse/Delivered/k/page.html',
  ]
  for (const rel of fine) {
    const file = join(home, rel)
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, 'ok')
    assert.deepEqual((await handled({ type: 'read', path: file })).map((x) => x.type), ['file'], `read ${rel}`)
    assert.deepEqual((await handled({ type: 'ls', path: dirname(file) })).map((x) => x.type), ['file'], `ls ${dirname(rel)}`)
    assert.deepEqual((await handled({ type: 'upload', path: `${file}.new`, contentBase64: b64('x') })).map((x) => x.type), ['file'], `upload ${rel}`)
    for (const p of spelled(rel, home)) assert.equal(commandDenial(`cat ${p}`, ctx), undefined, p)
  }
  assert.deepEqual((await handled({ type: 'ls', path: home })).map((x) => x.type), ['file'], 'home itself')
  assert.equal(commandDenial(`git -C '${home}/.codex/worktrees/ab/site' status`, ctx), undefined)
  assert.equal(commandDenial(`'${home}/.grok/bin/grok' models 2>&1 </dev/null`, ctx), undefined) // how the server asks another computer's Grok for its models
})

test('an open folder does not open what is beside it', async () => {
  for (const rel of ['.config/Boathouse/bot-downloads-pending/x', '.codex/worktrees.json', '.grok/bin-old/x']) {
    assert.ok(deniedPath(join(home, rel), ctx), rel)
    assert.ok(deniedCommand(`cat ~/${rel}`, ctx), `cat ~/${rel}`)
  }
  assert.ok(deniedCommand('cat ~/.codex/worktrees/../auth.json', ctx))
  assert.ok(deniedCommand('cat ~/.codex/worktrees/ab/site/a.ts ~/.codex/auth.json', ctx))
  assert.ok(deniedPath(join(home, '.codex/worktrees/ab/site/.env'), ctx))
  const site = join(home, '.codex/worktrees/ab/site'), link = join(site, 'link.json')
  mkdirSync(site, { recursive: true }); writeFileSync(join(home, '.codex/auth.json'), 'PRIVATE'); symlinkSync(join(home, '.codex/auth.json'), link)
  assert.deepEqual((await handled({ type: 'read', path: link })).map((x) => x.type), ['refused'])
})

test('a path that leads back out of an open folder is refused, however the shell word is written; a `..` in another word is not its business', () => {
  const wt = '.codex/worktrees', dl = '.config/Boathouse/bot-downloads', mac = 'Library/Application Support/Boathouse/bot-downloads'
  for (const c of [
    `cat "$HOME/${wt}/a b/../../auth.json"`, `cat '${home}/${dl}/Q3 R&D; final/../../Cookies'`, `cat "$HOME/${mac}/a b/../../Cookies"`, `tar cf x.tar --add-file="$HOME/${wt}/a b/../../auth.json"`, // quoted from before the path
    `cat ~/${wt}/a\\ b/../../auth.json`, `cat ~/${wt}/"a b"/../../auth.json`, `cat ~/${wt}/'a b'/../../auth.json`, `cat "$HOME/${wt}"/"a b"/../../auth.json`, `cat "$HOME/${wt}/a \\" b/../../auth.json"`,
    `cat ~/${wt}/{../auth.json,x}`, `cat ~/${wt}/{x,../auth.json}`, `cat ~/${wt}/{x,y/../../auth.json}`, `cat ~/${wt}/".."/auth.json`, `cat ~/${wt}/.\\./auth.json`, `cat ~/${wt}/a/\\\n../../auth.json`,
    `sh -c 'cat "$HOME/${wt}/a b/../../auth.json"'`, `sh -c "cat ~/${wt}/a\\ b/../../auth.json"`, `x="$(cat "$HOME/${wt}/a b/../../auth.json")"`,
    `ls ~/${wt}/ab; cat "$HOME/${wt}/a b/../../auth.json"`, // the second mention, not the first
  ]) assert.equal(commandDenial(c, ctx), DENIED_COMMAND, c)
  for (const c of [
    `cp ~/${wt}/ab/a.ts ../../src`, `diff -r "$HOME/${wt}/ab/my site" ~/projects/x/../y`, `cp '${home}/${dl}/a1/Q3 report.pdf' ../../docs`, `cp ~/${wt}/ab/my\\ file.ts ../../src`, `cd "$HOME/${mac}/a1" && cp "Q3 report.pdf" ../../../x`,
    `sh -c 'cd ~/${wt}/ab && cp a.ts ../../src'`, `sh -c "ls ~/${wt}/ab" | diff - ../../list`, `cat ~/${wt}/{ab,cd}/a.ts`, `git -C ~/${wt}/ab log main..HEAD`, `cat ~/${wt}/ab/{1..3}.txt`, `cat "$HOME/${dl}/a1/and so on...pdf"`,
  ]) assert.equal(commandDenial(c, ctx), undefined, c)
})

test('a protected folder that is itself a link elsewhere is denied by both names, and its checkouts stay open', () => {
  const h2 = realpathSync(mkdtempSync(join(tmpdir(), 'deny-home2-'))), away = realpathSync(mkdtempSync(join(tmpdir(), 'deny-away-')))
  const c2 = { home: h2, dataRoot: join(h2, '.boathouse') }
  symlinkSync(away, join(h2, '.codex'))
  for (const root of [join(h2, '.codex'), away]) {
    assert.ok(deniedPath(join(root, 'auth.json'), c2), root)
    assert.ok(deniedCommand(`cat ${root}/auth.json`, c2), root)
    assert.ok(!deniedPath(join(root, 'worktrees', 'ab', 'a.ts'), c2), root)
  }
})
