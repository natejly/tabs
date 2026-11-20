// Pure helpers for install-local's backup housekeeping (unit-tested).
const stampOf = (n) => n.replace(/^[^-]+-backup-/, '')
export const isLegacyBackupApp = (n) => /^(Tabs|Boathouse)-backup-.*\.app$/.test(n)
/** Zip backups to delete: per source name (Tabs / Boathouse) keep only the newest `keep`, so a first post-rename install, which zips both apps with one stamp, loses neither. */
export const backupsToPrune = (names, keep = 1) => {
  const zips = names.filter((n) => /^(Tabs|Boathouse)-backup-.*\.zip$/.test(n))
  return ['Tabs', 'Boathouse'].flatMap((who) => zips.filter((n) => n.startsWith(`${who}-backup-`)).sort((a, b) => stampOf(a).localeCompare(stampOf(b))).slice(0, -keep))
}
