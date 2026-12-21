import { defineConfig } from '@playwright/test'
import type { Env } from './fixtures'

// BG-DD round 4: the second capture file (surfaces round 3 could not seed). 760x480 is the app minimum (src/main/window.ts).
export default defineConfig<Env>({
  testDir: '.',
  testMatch: '**/bgdd-capture2.spec.ts',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  projects: [
    { name: 'min-dark', use: { size: { width: 760, height: 480 }, theme: 'dark' } satisfies Partial<Env> },
    { name: 'large-light', use: { size: { width: 1600, height: 1000 }, theme: 'light' } satisfies Partial<Env> },
  ],
})
