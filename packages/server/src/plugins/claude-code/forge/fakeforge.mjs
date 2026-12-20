#!/usr/bin/env node
// A scripted stand-in for `glab`, `az` and `tea` (test helper, not the real CLIs; installed under each name). It makes no network call and reads no credential file.
// FAKE_FORGE_DIR holds the state: calls.log (one JSON argv per line), `signedout`, `noext` (az), `offline`, `pr-<key>.json` (glab mr view <key>, az repos pr show --id <key>),
// `list-<branch>.json` (az repos pr list for refs/heads/<branch>), `tealist.json` (tea pulls list), `logins.json` (tea login list). Anything it does not know exits 2, so a test sees an unexpected call.
import fs from 'node:fs'
import path from 'node:path'

const d = process.env.FAKE_FORGE_DIR
const name = path.basename(process.argv[1])
const a = process.argv.slice(2)
fs.appendFileSync(path.join(d, 'calls.log'), `${JSON.stringify([name, ...a])}\n`)
fs.appendFileSync(path.join(d, 'cwds.log'), `${process.cwd()}\n`)
const has = (f) => fs.existsSync(path.join(d, f))
const read = (f) => fs.readFileSync(path.join(d, f), 'utf8')
const out = (s) => { process.stdout.write(s); process.exit(0) }
const fail = (msg, code = 1) => { process.stderr.write(`${msg}\n`); process.exit(code) }
const key = (r) => r.replace(/[/:]/g, '_')
const is = (...w) => w.every((x, i) => a[i] === x)

const created = (url) => { if (has('createfail')) fail('create failed: boom'); out(`${url}\n`) }
if (name === 'glab') {
  if (is('mr', 'create')) created('https://gitlab.example.com/o/r/-/merge_requests/9')
  if (is('--version')) out('glab 1.0.0 (fake)\n')
  if (is('auth', 'status')) { if (has('signedout')) fail('x not logged in; run: glab auth login'); out('Logged in\n') }
  if (is('mr', 'note')) out('')
  if (is('ci', 'get')) out(has('ciget.json') ? read('ciget.json') : '{"jobs":[]}')
  if (is('ci', 'trace')) out(has('trace.txt') ? read('trace.txt') : 'log\n')
  if (is('ci', 'retry')) out('')
  if (is('mr', 'view')) {
    if (has(`pr-${key(a[2])}.json`)) out(read(`pr-${key(a[2])}.json`))
    if (has('offline')) fail('error connecting to gitlab.example.com')
    fail(`no merge requests found for branch "${a[2]}"`)
  }
}
if (name === 'az') {
  if (is('repos', 'pr', 'create')) out('{"pullRequestId":9}')
  if (is('version')) out('{"azure-cli":"0.0"}\n')
  if (is('extension', 'show')) { if (has('noext')) fail("The extension azure-devops is not installed."); out('') }
  if (is('account', 'show')) { if (has('signedout')) fail("Please run 'az login' to setup account."); out('') }
  if (is('repos', 'pr', 'show')) {
    if (has(`pr-${key(a[4])}.json`)) out(read(`pr-${key(a[4])}.json`))
    if (has('offline')) fail('Failed to establish a connection')
    fail(`TF401180: The requested pull request was not found.`)
  }
  if (is('repos', 'pr', 'list')) {
    const b = a[4].replace(/^refs\/heads\//, '')
    if (has('offline')) fail('Failed to establish a connection')
    out(has(`list-${key(b)}.json`) ? read(`list-${key(b)}.json`) : '[]')
  }
}
if (name === 'tea') {
  if (is('comment')) out('')
  if (is('pulls', 'create')) created('https://git.example.com/o/r/pulls/9')
  if (is('--version')) out('tea 0.0.0 (fake)\n')
  if (is('login', 'list')) { if (has('signedout')) out('[]'); out(has('logins.json') ? read('logins.json') : '[{"name":"x","url":"https://git.example.com","user":"u","default":true}]') }
  if (is('pulls', 'list')) { if (has('offline')) fail('dial tcp: lookup git.example.com: no such host'); out(has('tealist.json') ? read('tealist.json') : '[]') }
}
fail(`fakeforge: ${name} ${a.join(' ')} is not supported`, 2)
