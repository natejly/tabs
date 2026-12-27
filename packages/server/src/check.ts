import path from 'node:path'
import { checkData, failedCheck } from './datacheck.js'

// node check.mjs <data folder>: would this release run on that data? Prints one JSON object (datacheck.ts) and ends with 0 or 1. It changes the folder: give it a copy.
const folder = process.argv[2]
console.log = console.error // stdout is the answer and nothing else
if (folder) process.env.BOATHOUSE_DATA_ROOT = path.resolve(folder) // nothing may fall back to this account's own data
const result = folder ? await checkData(path.resolve(folder)).catch(failedCheck) : failedCheck(new Error('Usage: check <data folder>'))
process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1))
