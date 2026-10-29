// Generates clients/browser-extension/avatar-art.js for the side panel (see avatar-tables.tsx).
// `pnpm --filter @boathouse/desktop exec tsx --tsconfig tsconfig.web.json scripts/avatar-web.tsx [out.js]`
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { avatarWebJs } from './avatar-tables'

const out = process.argv[2] ?? fileURLToPath(new URL('../../../clients/browser-extension/avatar-art.js', import.meta.url))
writeFileSync(out, avatarWebJs())
console.log('wrote', out)
