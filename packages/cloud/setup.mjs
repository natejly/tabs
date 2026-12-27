#!/usr/bin/env node
// Puts Tabs Cloud on your own Cloudflare account. Safe to run again: it updates the code and keeps the data.
//   pnpm --filter @boathouse/cloud run setup --email=<google email> --client=<oauth client id>[,<id>]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DB_NAME = 'tabs-cloud'
export const CONFIG_FILE = 'wrangler.local.json'
const here = fileURLToPath(new URL('.', import.meta.url))
const USAGE = `Usage: pnpm --filter @boathouse/cloud run setup --email=<google email> --client=<oauth client id>[,<id>] [--account=<cloudflare account id>] [--dry-run]
Tabs shows this command, filled in, under Settings > Backup & storage > Tabs Cloud.`

/** `saved` is the last config written, so an update needs no arguments. */
export function parseArgs(argv, saved) {
  const got = {}
  for (const a of argv) {
    if (a === '--') continue
    if (a === '--dry-run') { got.dryRun = true; continue }
    if (a === '--help' || a === '-h') return { help: true }
    const m = /^--(email|client|account)=(.*)$/s.exec(a)
    if (!m) throw new Error(`Not understood: ${a}`)
    got[m[1]] = m[2].trim()
  }
  const email = (got.email ?? saved?.vars?.OWNER_EMAIL ?? '').toLowerCase()
  const clients = (got.client ?? saved?.vars?.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(email)) throw new Error('Give the Google account that may use this cloud: --email=you@gmail.com')
  if (!clients.length || !clients.every((c) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(c))) throw new Error('Give the Google client id Tabs signs in with: --client=1234-abc.apps.googleusercontent.com')
  const account = got.account ?? saved?.account_id
  if (account !== undefined && !/^[0-9a-f]{32}$/.test(account)) throw new Error('A Cloudflare account id is 32 letters and digits')
  return { email, client: clients.join(','), ...(account ? { account } : {}), dryRun: !!got.dryRun }
}

export function buildConfig({ email, client, account, databaseId }) {
  return {
    name: DB_NAME,
    main: 'src/index.ts',
    compatibility_date: '2026-01-01',
    ...(account ? { account_id: account } : {}),
    workers_dev: true,
    preview_urls: false,
    send_metrics: false,
    d1_databases: [{ binding: 'DB', database_name: DB_NAME, database_id: databaseId }],
    vars: { OWNER_EMAIL: email, GOOGLE_CLIENT_IDS: client },
    triggers: { crons: ['17 3 * * *'] },
  }
}

/** The id of our database in `wrangler d1 list --json`. */
export function databaseId(json) {
  const list = JSON.parse(json.slice(json.indexOf('[')))
  return list.find((d) => d.name === DB_NAME)?.uuid
}

/** The address in the lines `wrangler deploy` leaves in WRANGLER_OUTPUT_FILE_PATH. */
export function deployedUrl(ndjson) {
  for (const line of ndjson.split('\n').filter(Boolean).reverse()) {
    const e = JSON.parse(line)
    if (e.type !== 'deploy') continue
    const url = (e.targets ?? []).map((t) => /https:\/\/\S+/.exec(t)?.[0]).find(Boolean)
    if (url) return url.replace(/\/$/, '')
  }
}

export const STEPS = [
  'Check you are signed in to Cloudflare (wrangler whoami; if not, wrangler login opens your browser)',
  `Find or create the D1 database "${DB_NAME}"`,
  `Write ${CONFIG_FILE} with the database id, your email, the client id and a daily clean-up`,
  'Apply schema.sql to the database (keeps what is there)',
  'Deploy the Worker and print its address',
]

function wrangler(args, { capture = false, env = {}, soft = false } = {}) {
  const windows = process.platform === 'win32'
  const r = spawnSync(windows ? 'npx.cmd' : 'npx', ['--yes', 'wrangler@4', ...args.map((a) => (windows ? `"${a}"` : a))], {
    cwd: here, shell: windows, encoding: 'utf8', env: { ...process.env, ...env }, stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  })
  if (r.error) throw r.error
  if (r.status !== 0 && !soft) {
    if (capture) process.stdout.write(r.stdout)
    throw new Error(`"wrangler ${args.slice(0, 2).join(' ')}" did not finish. Its message is above; run setup again once it is sorted.`)
  }
  return { ok: r.status === 0, out: r.stdout ?? '' }
}

function whoami() {
  const r = wrangler(['whoami', '--json'], { capture: true, soft: true })
  return r.ok ? JSON.parse(r.out.slice(r.out.indexOf('{'))) : undefined
}

function main() {
  const file = join(here, CONFIG_FILE)
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  const args = parseArgs(process.argv.slice(2), saved)
  if (args.help) return console.log(USAGE)
  if (args.dryRun) return console.log(`For ${args.email}, this would:\n${STEPS.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}\nNothing was changed.`)
  const step = (i) => console.log(`\n== ${i + 1}/${STEPS.length} ${STEPS[i]}`)

  step(0)
  let me = whoami()
  if (!me) {
    wrangler(['login'])
    me = whoami()
    if (!me) throw new Error('Still not signed in to Cloudflare.')
  }
  const accounts = me.accounts ?? []
  const account = args.account ?? process.env.CLOUDFLARE_ACCOUNT_ID
  if (!account && accounts.length > 1) throw new Error(`Your sign-in reaches several Cloudflare accounts. Run again with --account=<id>:\n${accounts.map((a) => `  ${a.id}  ${a.name}`).join('\n')}`)
  const env = account ? { CLOUDFLARE_ACCOUNT_ID: account } : {}

  step(1)
  const find = () => databaseId(wrangler(['d1', 'list', '--json'], { capture: true, env }).out)
  let id = find()
  if (!id) {
    wrangler(['d1', 'create', DB_NAME, '--update-config=false'], { env })
    id = find()
    if (!id) throw new Error(`The database "${DB_NAME}" was made but is not listed yet. Run setup again.`)
  } else console.log('Found it.')

  step(2)
  writeFileSync(file, `${JSON.stringify(buildConfig({ ...args, account, databaseId: id }), null, 2)}\n`)

  step(3)
  wrangler(['d1', 'execute', DB_NAME, '--remote', '--file', 'schema.sql', '--yes', '--config', CONFIG_FILE], { env })

  step(4)
  const dir = mkdtempSync(join(tmpdir(), 'tabs-cloud-'))
  let url
  try {
    const out = join(dir, 'deploy.ndjson')
    wrangler(['deploy', '--config', CONFIG_FILE], { env: { ...env, WRANGLER_OUTPUT_FILE_PATH: out } })
    if (existsSync(out)) url = deployedUrl(readFileSync(out, 'utf8'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  console.log(`\nTabs Cloud is up${url ? ` at ${url}` : '. Its address is in the lines above (it ends in workers.dev)'}.
Next, on each of your computers: open Tabs, go to Settings > Backup & storage > Tabs Cloud, paste ${url ?? 'the address'}, pick your Google account and choose a passphrase.
Use the same passphrase everywhere. It cannot be recovered. A new address can take a minute to answer.`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`)
    process.exitCode = 1
  }
}
