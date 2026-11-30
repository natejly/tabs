import path from 'node:path'

/**
 * Repo-shipped read-only files (docs/guide, future helper binaries). Source runs read the repo; the packaged app sets
 * BOATHOUSE_RESOURCES to its Resources dir, where electron-builder copies docs/ and bin/. Never use import.meta.url for these:
 * the server is bundled into one file there.
 */
export const resourcePath = (...rel: string[]): string =>
  path.join(process.env.BOATHOUSE_RESOURCES ?? path.resolve(import.meta.dirname, '..', '..', '..'), ...rel)
