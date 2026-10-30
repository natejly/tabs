import { runAll } from './harness.js'
import { markdown, summarize, writeBaseline } from './report.js'
import { SCENARIOS } from './scenarios.js'

const args = new Set(process.argv.slice(2))
const only = process.argv.slice(2).find((a) => !a.startsWith('--'))
const results = await runAll(only ? SCENARIOS.filter((s) => s.id === only) : SCENARIOS)
if (args.has('--json')) console.log(JSON.stringify({ summary: summarize(results), results }, null, 2))
else console.log(markdown(results))
if (args.has('--update-baseline')) {
  if (only) throw new Error('--update-baseline needs the full scenario list')
  writeBaseline(results)
  console.error('baseline.json updated')
}
process.exit(0)
