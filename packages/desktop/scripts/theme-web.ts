// Writes clients/browser-extension/themes.js (see protocol/src/themeWeb.ts).
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { themeWeb } from '../../protocol/src/themeWeb'

const out = process.argv[2] ?? fileURLToPath(new URL('../../../clients/browser-extension/themes.js', import.meta.url))
writeFileSync(out, themeWeb())
console.log('wrote', out)
