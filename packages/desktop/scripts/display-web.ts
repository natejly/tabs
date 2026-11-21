// Writes clients/browser-extension/display.js (see protocol/src/displayWeb.ts).
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { displayWeb } from '../../protocol/src/displayWeb'

const out = process.argv[2] ?? fileURLToPath(new URL('../../../clients/browser-extension/display.js', import.meta.url))
writeFileSync(out, displayWeb())
console.log('wrote', out)
