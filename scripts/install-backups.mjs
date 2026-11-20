// Pure helpers for install-local's backup housekeeping (unit-tested).
const stampOf = (n) => n.replace(/^[^-]+-backup-/, '')
export const isLegacyBackupApp = (n) => /^(Tabs|Boathouse)-backup-.*\.app$/.test(n)
/** Zip backups to delete, keeping only the newest `keep` (stamps sort chronologically). */
export const backupsToPrune = (names, keep = 1) =>
  names.filter((n) => /^(Tabs|Boathouse)-backup-.*\.zip$/.test(n)).sort((a, b) => stampOf(a).localeCompare(stampOf(b))).slice(0, -keep)
