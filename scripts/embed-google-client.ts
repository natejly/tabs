// Embed the default Google OAuth client: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET from the env or `--env-file <path>`.
// Run: pnpm --filter @boathouse/server exec tsx ../../scripts/embed-google-client.ts [--env-file .env]
// Never prints the secret.
import fs from 'node:fs'
import path from 'node:path'
import { encryptClient } from '../packages/server/src/plugins/google/builtin-client.js'

const args = process.argv.slice(2)
const i = args.indexOf('--env-file')
const env: Record<string, string | undefined> = { ...process.env }
if (i >= 0) {
  const f = args[i + 1]
  if (!f) { console.error('--env-file needs a path'); process.exit(1) }
  for (const line of fs.readFileSync(path.resolve(process.env.INIT_CWD ?? process.cwd(), f), 'utf8').split('\n')) {
    const m = /^\s*(?:export\s+)?(GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET)\s*=\s*(.*?)\s*$/.exec(line)
    if (m) env[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2')
  }
}
const id = env.GOOGLE_CLIENT_ID?.trim() ?? '', secret = env.GOOGLE_CLIENT_SECRET?.trim() ?? ''
if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) { console.error('GOOGLE_CLIENT_ID must end with .apps.googleusercontent.com'); process.exit(1) }
if (secret.length < 8 || secret.length > 200) { console.error('GOOGLE_CLIENT_SECRET must be 8 to 200 characters'); process.exit(1) }

const file = new URL('../packages/server/src/plugins/google/builtin-client.ts', import.meta.url)
const src = fs.readFileSync(file, 'utf8')
const re = /(\/\/ EMBEDDED-BLOB-START\n)[\s\S]*?(\/\/ EMBEDDED-BLOB-END)/
if (!re.test(src)) { console.error('markers not found in builtin-client.ts'); process.exit(1) }
const b = encryptClient(id, secret)
fs.writeFileSync(file, src.replace(re, `$1export const BLOB: Blob = ${JSON.stringify(b).replace(/"(\w+)":/g, '$1:').replace(/"/g, "'")}\n$2`))
console.log(`client ${id}: written`)
