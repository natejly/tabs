// Writes ios/BoathouseKit/Sources/BoathouseKit/ThemeTokens.swift (see protocol/src/themeSwift.ts).
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { themeSwift } from '../../protocol/src/themeSwift'

const out = process.argv[2] ?? fileURLToPath(new URL('../../../ios/BoathouseKit/Sources/BoathouseKit/ThemeTokens.swift', import.meta.url))
writeFileSync(out, themeSwift())
console.log('wrote', out)
