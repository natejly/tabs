import fs from 'node:fs'
import path from 'node:path'
import { CASES } from './cases.js'
import { grade } from './grade.js'

// Grades model-written files: `tsx run.ts <dir>`, one file per case named `<case id>.<anything>.ts`. Prints the problems found
// and exits 1 when any file has one. The files are code the grader runs: run it where that is acceptable.
const dir = process.argv[2]
if (!dir) { console.error('usage: tsx run.ts <dir of answers>'); process.exit(2) }
let bad = 0
for (const c of CASES) {
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith(`${c.id}.`) && /\.m?ts$|\.m?js$/.test(x))) {
    const problems = await grade(fs.readFileSync(path.join(dir, f), 'utf8'), c)
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${f}${problems.map((p) => `\n  - ${p}`).join('')}`)
    if (problems.length) bad++
  }
}
process.exit(bad ? 1 : 0)
