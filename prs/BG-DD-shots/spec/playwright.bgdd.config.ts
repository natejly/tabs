import { defineConfig } from '@playwright/test'
import type { Env } from './fixtures'

// BG-DD capture config: the app's minimum window (760x480, src/main/window.ts), plus a large light window. nokeys = no provider key, so the composer banner shows.
export default defineConfig<Env>({
  testDir: '.',
  testMatch: '**/bgdd-capture.spec.ts',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  projects: [
    { name: 'min-dark', use: { size: { width: 760, height: 480 }, theme: 'dark' } satisfies Partial<Env> },
    { name: 'min-dark-nokeys', use: { size: { width: 760, height: 480 }, theme: 'dark', keys: false } satisfies Partial<Env> },
    { name: 'large-light', use: { size: { width: 1600, height: 1000 }, theme: 'light' } satisfies Partial<Env> },
  ],
})
