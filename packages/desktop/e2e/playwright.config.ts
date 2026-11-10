import { defineConfig } from '@playwright/test'
import type { Env } from './fixtures'

const sizes = { small: { width: 900, height: 600 }, large: { width: 1600, height: 1000 } }
const projects = (['small', 'large'] as const).flatMap((size) => (['light', 'dark'] as const).map((theme) => ({
  name: `${size}-${theme}`,
  testIgnore: ['**/setup.spec.ts', '**/uireg.spec.ts', '**/smoke.spec.ts'],
  use: { size: sizes[size], theme } satisfies Partial<Env>,
})))
/** The UI regression runs at the two sizes named in the brief, dark theme. The suite above already covers light and dark. */
const uireg = [
  { name: 'uireg-900x600', size: { width: 900, height: 600 } },
  { name: 'uireg-1920x1200', size: { width: 1920, height: 1200 } },
].map(({ name, size }) => ({
  name,
  testMatch: '**/uireg.spec.ts',
  use: { size, theme: 'dark' as const } satisfies Partial<Env>,
}))

export default defineConfig<Env>({
  testDir: '.',
  testMatch: '**/*.spec.ts', // includes e2e/pr/ scoped specs
  workers: 1, // one Electron + one throwaway server at a time (the gate caps total load)
  // Known-bad tests carry @quarantine in the title (docs/testing/QUARANTINE.md). Default runs skip them; `pnpm test:quarantine` runs only them.
  ...(process.env.QUARANTINE ? { grep: /@quarantine/ } : { grepInvert: /@quarantine/ }),
  timeout: 60_000,
  expect: { timeout: 7_000 },
  reporter: [['list']],
  projects: [...projects, ...uireg, { name: 'smoke', testMatch: '**/smoke.spec.ts', use: { size: sizes.large, theme: 'dark' as const } satisfies Partial<Env> }, { name: 'setup', testMatch: '**/setup.spec.ts', timeout: 120_000 }],
})
