#!/usr/bin/env node
// Hourly overnight QA. See docs/testing.md. Never the full suite, never a rebuild.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const WINDOW_MS = 70 * 60 * 1000
export const SCOPED_TITLE = 'QA hourly: scoped tests failed'
export const PERSONA_TITLE = 'QA hourly: persona tests failed'
export const REPO = 'natejly/boathouse'
export const SCOPED_CMD = ['pnpm', 'test:scoped', '--no-e2e']
export const PERSONA_CMDS = [
  ['pnpm', 'exec', 'tsx', '--test', '--test-timeout=120000', 'src/personas/scenarios.test.ts'],
  ['pnpm', 'exec', 'tsx', '--tsconfig', 'tsconfig.web.json', '--test', 'src/test/personas.test.ts'],
]
export const PERSONA_CWD = ['packages/server', 'packages/desktop']

const LOG_DIR = join(homedir(), 'Library/Logs/Boathouse')
const LOG = join(LOG_DIR, 'qa-hourly.log')
const LAST = '/tmp/qa-hourly-last.md'
const STATE = join(LOG_DIR, 'qa-hourly-persona.json')

export function shouldSkip(commitCount, personaLastPassed) {
  return commitCount === 0 && personaLastPassed === true
}

/** Kinds to run. Empty means exit without tests. */
export function plan(commitCount, personaLastPassed) {
  if (shouldSkip(commitCount, personaLastPassed)) return []
  const kinds = []
  if (commitCount > 0) kinds.push('scoped')
  kinds.push('persona')
  return kinds
}

export function commandsFor(kinds) {
  const out = []
  if (kinds.includes('scoped')) out.push({ cwd: '.', cmd: SCOPED_CMD })
  if (kinds.includes('persona')) PERSONA_CMDS.forEach((cmd, i) => out.push({ cwd: PERSONA_CWD[i], cmd }))
  return out
}

/** True when a command is the full suite, an install, or a desktop rebuild. */
export function forbidden(args) {
  const s = args.join(' ')
  if (/\btest:full\b|\belectron-vite\b|\bpnpm install\b|\btest:full\b/.test(s)) return true
  if (args[0] === 'pnpm' && (args[1] === 'e2e' || args[1] === 'test' || args[1] === 'install')) return true
  return false
}

export function needsIssue(openTitles, title) {
  return !openTitles.includes(title)
}

export function shas(out) {
  return out.split('\n').map((s) => s.trim()).filter((s) => /^[0-9a-f]{7,40}$/.test(s))
}

export function windowIso(now, windowMs = WINDOW_MS) {
  return new Date(now - windowMs).toISOString()
}

export function formatLine(iso, status, extra) {
  return `${iso}  ${status}  ${extra}`
}

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'git failed').trim())
  return (r.stdout || '').trim()
}

function readState() {
  try { return JSON.parse(readFileSync(STATE, 'utf8')) } catch { return { personaOk: false } }
}

function writeState(personaOk, head) {
  mkdirSync(LOG_DIR, { recursive: true })
  writeFileSync(STATE, JSON.stringify({ personaOk, head, at: new Date().toISOString() }) + '\n')
}

function run(cmd, cwd, env) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, env: { ...process.env, ...env }, encoding: 'utf8' })
  const out = `${r.stdout || ''}${r.stderr || ''}`
  process.stdout.write(out)
  return { ok: r.status === 0, out: out.slice(-8000), status: r.status }
}

function openTitles(title) {
  const r = spawnSync('gh', ['issue', 'list', '--repo', REPO, '--state', 'open', '--limit', '50', '--search', `in:title ${JSON.stringify(title)}`, '--json', 'title'], { encoding: 'utf8' })
  if (r.status !== 0) return { ok: false, titles: [], err: (r.stderr || r.stdout || 'gh failed').trim() }
  try {
    const rows = JSON.parse(r.stdout || '[]')
    return { ok: true, titles: rows.map((row) => row.title), err: '' }
  } catch (e) { return { ok: false, titles: [], err: String(e) } }
}

function fileIssue(title, body) {
  const existing = openTitles(title)
  if (!existing.ok) return `could not list issues: ${existing.err}`
  if (!needsIssue(existing.titles, title)) return `open issue already titled "${title}"`
  const r = spawnSync('gh', ['issue', 'create', '--repo', REPO, '--title', title, '--body', body], { encoding: 'utf8' })
  if (r.status !== 0) return `could not create issue: ${(r.stderr || r.stdout || '').trim()}`
  return (r.stdout || '').trim() || 'issue created'
}

function main() {
  const root = git(['rev-parse', '--show-toplevel'])
  process.chdir(root)
  const fetched = spawnSync('git', ['fetch', 'origin', 'build'], { encoding: 'utf8' })
  const fetchNote = fetched.status === 0 ? '' : `fetch failed, using the origin/build already here: ${(fetched.stderr || '').trim()}`
  const now = Date.now()
  const iso = windowIso(now)
  const commits = shas(git(['rev-list', 'origin/build', `--since=${iso}`]))
  const head = git(['rev-parse', 'origin/build'])
  const state = readState()
  const when = new Date(now).toISOString()
  mkdirSync(LOG_DIR, { recursive: true })

  if (shouldSkip(commits.length, state.personaOk === true)) {
    const line = formatLine(when, 'skip', `commits=0 persona=last-passed head=${head.slice(0, 8)}`)
    const md = `# QA hourly\n\n${line}\n\n${fetchNote}\n`
    appendFileSync(LOG, line + (fetchNote ? `\n${fetchNote}` : '') + '\n')
    writeFileSync(LAST, md)
    console.log(line)
    return
  }

  const base = git(['rev-list', '-1', `--before=${iso}`, 'origin/build']) || shas(git(['rev-list', '--max-parents=0', 'origin/build'])).at(-1)
  const kinds = plan(commits.length, state.personaOk === true)
  const results = []
  for (const step of commandsFor(kinds)) {
    if (forbidden(step.cmd)) throw new Error(`refusing ${step.cmd.join(' ')}`)
    const env = step.cmd.includes('test:scoped') ? { SCOPED_BASE: base } : {}
    const cwd = step.cwd === '.' ? root : join(root, step.cwd)
    const r = run(step.cmd, cwd, env)
    const kind = step.cmd.includes('test:scoped') ? 'scoped' : 'persona'
    results.push({ kind, ...r, cmd: step.cmd.join(' ') })
  }
  if (kinds.includes('persona')) writeState(results.filter((r) => r.kind === 'persona').every((r) => r.ok), head)

  const scoped = results.filter((r) => r.kind === 'scoped')
  const persona = results.filter((r) => r.kind === 'persona')
  const scopedStatus = scoped.length ? (scoped.every((r) => r.ok) ? 'pass' : 'fail') : 'not-run'
  const personaStatus = persona.length ? (persona.every((r) => r.ok) ? 'pass' : 'fail') : 'not-run'
  const line = formatLine(when, scopedStatus === 'fail' || personaStatus === 'fail' ? 'fail' : 'ok', `commits=${commits.length} scoped=${scopedStatus} persona=${personaStatus} head=${head.slice(0, 8)}`)
  const issues = []
  const detail = results.map((r) => `## ${r.cmd}\n\nexit ${r.status}\n\n\`\`\`\n${r.out.slice(-4000)}\n\`\`\``).join('\n\n')
  if (scopedStatus === 'fail') issues.push(fileIssue(SCOPED_TITLE, `Hourly scoped tests failed at ${when} on \`${head}\`.\n\n${detail.slice(0, 6000)}`))
  if (personaStatus === 'fail') issues.push(fileIssue(PERSONA_TITLE, `Hourly persona tests failed at ${when} on \`${head}\`.\n\n${detail.slice(0, 6000)}`))
  const md = [`# QA hourly`, '', line, '', fetchNote, '', `Commits: ${commits.join(' ') || '(none)'}`, '', `Base: ${base || '(none)'}`, '', ...issues.map((i) => `Issue: ${i}`), '', detail].join('\n')
  appendFileSync(LOG, [line, fetchNote, ...issues].filter(Boolean).join('\n') + '\n' + detail.slice(0, 2000) + '\n')
  writeFileSync(LAST, md)
  console.log(line)
  if (scopedStatus === 'fail' || personaStatus === 'fail') process.exit(1)
}

function isDirect() {
  const arg = process.argv[1]
  if (!arg) return false
  try { return realpathSync(arg) === realpathSync(fileURLToPath(import.meta.url)) } catch { return import.meta.url === pathToFileURL(resolve(arg)).href }
}

if (isDirect()) main()
