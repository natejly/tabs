// Pure helpers for install-local's backup housekeeping (unit-tested).
const stampOf = (n) => n.replace(/^[^-]+-backup-/, '')
export const isLegacyBackupApp = (n) => /^(Tabs|Boathouse)-backup-.*\.app$/.test(n)
/** Housekeeping after an install: old backups are only touched once the new app answered its health check. A failed install keeps every backup (they are what a restore uses). */
export const cleanupAfterInstall = (names, healthy) => (healthy ? { legacy: names.filter(isLegacyBackupApp), prune: backupsToPrune(names) } : { legacy: [], prune: [] })
/** macOS: steps that put the previous apps back after a failed install. `lives` = [{ app, trash, zip, moved }] for each old app that was moved aside. Prefers the Trash copy (a move, keeps signature and xattrs), else unzips the backup. */
export const macRestorePlan = (lives, dest, exists) => [
  ...(lives.some((l) => l.moved) ? [{ op: 'remove', path: dest }] : []), // the half-installed new app
  ...lives.filter((l) => l.moved).map((l) => (exists(l.trash) ? { op: 'move', from: l.trash, to: l.app } : { op: 'unzip', zip: l.zip, into: l.app.replace(/\/[^/]+$/, '') })),
]
/** Linux: the previous copy was renamed to `prev`; put it back over whatever was copied. Nothing to do when there was no previous copy. */
export const linuxRestorePlan = ({ dest, prev }, hadPrev) => (hadPrev ? [{ op: 'remove', path: dest }, { op: 'move', from: prev, to: dest }] : [{ op: 'remove', path: dest }])
/** The smoke test must see the packaged server answer: its /health version has to be the built package version. */
/** Whole copies of the app in `ps -axww -o pid=,command=`, by the programs that open one; Chromium's own processes carry --type=. */
export const appPids = (ps, bins) => ps.split('\n').flatMap((l) => {
  const m = /^\s*(\d+)\s(.*)$/.exec(l)
  return m && bins.some((b) => m[2] === b || m[2].startsWith(`${b} `)) && !/ --type=/.test(m[2]) ? [Number(m[1])] : []
})

export const smokeHealthMismatch = (health, expectedVersion) => {
  if (!health || typeof health.version !== 'string') return 'the server /health did not report a version (is the smoke server the packaged one?)'
  if (health.version !== expectedVersion) return `server /health says version ${health.version}, the built package is ${expectedVersion}`
  if (typeof health.commit !== 'string' || !health.commit) return 'the server /health did not report a commit'
  return null
}
/** When to give up on the new app: `ms` after its server was last seen copying or upgrading the data (minutes for a large database), 10 minutes at most. */
export const waitEnd = ({ start, end, now, ms, upgrading }) => (upgrading ? Math.max(end, Math.min(now + ms, start + 600_000)) : end)
/** Zip backups to delete: per source name (Tabs / Boathouse) keep only the newest `keep`, so a first post-rename install, which zips both apps with one stamp, loses neither. */
export const backupsToPrune = (names, keep = 1) => {
  const zips = names.filter((n) => /^(Tabs|Boathouse)-backup-.*\.zip$/.test(n))
  return ['Tabs', 'Boathouse'].flatMap((who) => zips.filter((n) => n.startsWith(`${who}-backup-`)).sort((a, b) => stampOf(a).localeCompare(stampOf(b))).slice(0, -keep))
}
