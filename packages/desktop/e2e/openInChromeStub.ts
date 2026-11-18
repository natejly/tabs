import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The Open-in-Chrome stub log, one per worker. fixtures.ts hands it to every app launch as BOATHOUSE_OPEN_IN_CHROME_STUB, so no spec can reach the real Chrome. The app starts once per worker, on the worker's first test: a spec file that set the env var itself at load only worked when its file ran first. Call `resetOpenLog()` at the top of a test that reads it. */
export const OPEN_LOG = join(mkdtempSync(join(tmpdir(), 'bh-oic-')), 'opened.log')
export const resetOpenLog = (): void => writeFileSync(OPEN_LOG, '')
resetOpenLog()
