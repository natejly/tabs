#!/usr/bin/env node
// Prints the commands that put the backup watch on your own Cloudflare account. It runs none of them and changes nothing.
//   pnpm --filter @boathouse/backup-watch run setup --bucket=<bucket name> --expected-gb=<size>
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const NAME = 'tabs-backup-watch'
export const CONFIG_FILE = 'wrangler.local.json'
const here = fileURLToPath(new URL('.', import.meta.url))
const rules = JSON.parse(readFileSync(new URL('./src/rules.json', import.meta.url), 'utf8'))
const USAGE = `Usage: pnpm --filter @boathouse/backup-watch run setup --bucket=<bucket name> --expected-gb=<size>
Prints the commands to run. README.md says how to work out the size.`

export function parseArgs(argv) {
  const got = {}
  for (const a of argv) {
    if (a === '--') continue
    if (a === '--config') { got.config = true; continue }
    if (a === '--help' || a === '-h') return { help: true }
    const m = /^--(bucket|expected-gb)=(.*)$/s.exec(a)
    if (!m) throw new Error(`Not understood: ${a.split('=')[0]}`)
    got[m[1]] = m[2].trim()
  }
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(got.bucket ?? '')) throw new Error('Give the name of the backup bucket: --bucket=<name>. It has 3 to 63 small letters, digits and hyphens.')
  if (!/^\d+(\.\d+)?$/.test(got['expected-gb'] ?? '') || !(Number(got['expected-gb']) > 0)) throw new Error('Give the size you expect the bucket to reach, in GB: --expected-gb=<number>')
  return { bucket: got.bucket, expectedGb: got['expected-gb'], config: !!got.config }
}

export function buildConfig({ bucket, expectedGb }) {
  return {
    name: NAME,
    main: 'src/index.ts',
    compatibility_date: '2026-01-01',
    // No address of any kind: it runs on its timer only.
    workers_dev: false,
    preview_urls: false,
    send_metrics: false,
    observability: { enabled: true },
    r2_buckets: [{ binding: 'BUCKET', bucket_name: bucket }],
    vars: { EXPECTED_GB: expectedGb },
    triggers: { crons: ['23 * * * *'] },
  }
}

/** [what it is for, the commands], in the order to run them. */
export function steps({ bucket, expectedGb }) {
  const w = 'npx wrangler@4', named = Object.entries(rules).map(([prefix, r]) => ({ prefix, id: prefix.slice(0, -1), ...r }))
  return [
    ['Go to this folder and sign in to Cloudflare', [`cd "${here}"`, `${w} login`]],
    ['Make the bucket. Skip this if you have it', [`${w} r2 bucket create ${bucket} --update-config=false`]],
    ['Keep new backups from being deleted or replaced, also by the server that made them. Skip rules the bucket has', named.filter((r) => r.lockDays).map((r) => `${w} r2 bucket lock add ${bucket} keep-${r.id} ${r.prefix} --retention-days ${r.lockDays}`)],
    ['Delete old backups. Skip rules the bucket has', named.filter((r) => r.deleteDays).map((r) => `${w} r2 bucket lifecycle add ${bucket} delete-${r.id} ${r.prefix} --expire-days ${r.deleteDays}`)],
    ['Read the rules back and compare them with the lines above', [`${w} r2 bucket lock list ${bucket}`, `${w} r2 bucket lifecycle list ${bucket}`]],
    [`Write the settings to ${CONFIG_FILE}, which git ignores`, [`node setup.mjs --bucket=${bucket} --expected-gb=${expectedGb} --config > ${CONFIG_FILE}`]],
    ['Put the Worker on your account', [`${w} deploy --config ${CONFIG_FILE}`]],
    ['Give it the address of the health check. Paste it when asked, so it stays out of your shell history', [`${w} secret put PING_URL --config ${CONFIG_FILE}`]],
    ['Watch the next run, at 23 minutes past the hour. It says "Pinged", or what is wrong', [`${w} tail --config ${CONFIG_FILE}`]],
  ]
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) return console.log(USAGE)
  if (args.config) return console.log(JSON.stringify(buildConfig(args), null, 2))
  console.log('Nothing has been changed. Run these yourself, in this order:')
  steps(args).forEach(([why, commands], i) => console.log(`\n${i + 1}. ${why}:\n${commands.map((c) => `   ${c}`).join('\n')}`))
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`)
    process.exitCode = 1
  }
}
